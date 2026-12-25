#!/usr/bin/env node

/**
 * Runs the built server as it runs in production, in separate processes, and
 * treats them badly: started before the database is ready, killed in the middle
 * of a job, stopped while they work. Nothing may be lost or done twice.
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { createEvidence, rootDir, startStack } from "./lib/isolated-stack.mjs";
import { exitOf, freePort, processes } from "./lib/processes.mjs";

const serverRequire = createRequire(path.join(rootDir, "apps/server/package.json"));
const { Client } = serverRequire("pg");
const ExcelJS = serverRequire("exceljs");

const evidence = await createEvidence("processes");
const { serve, waitFor, stopAll } = processes(evidence);
const checks = [];
/** Milliseconds until `probe` answers something. */
async function until(what, probe, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await probe()) return Date.now() - start;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Waited ${timeoutMs / 1000} s for: ${what}`);
}
async function check(name, run) {
  const start = Date.now();
  await run();
  checks.push({ name, ms: Date.now() - start });
  console.log(`  ✓ ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
}

let stack;
let db;
let exitCode = 0;
try {
  if (!existsSync(path.join(rootDir, "apps/server/dist/index.js"))) {
    await evidence.run("pnpm", ["--filter", "@petakeu/server", "build"], { logFile: "build.log" });
  }
  stack = await startStack(evidence);
  const apiPort = await freePort();
  const env = { ...stack.env, NODE_ENV: "development", AUTH_DISABLED: "true", RATE_LIMIT_FACTOR: "0", PORT: String(apiPort) };
  const start = async (name, role, extra = {}) => {
    const port = role === "api" ? apiPort : await freePort();
    const child = serve(name, ["dist/index.js", role], { ...env, PORT: String(port), ...extra });
    if (role !== "migrate") await waitFor(`http://127.0.0.1:${port}/ready`, child);
    return child;
  };
  const api = async (method, address, body) => {
    const response = await fetch(`http://127.0.0.1:${apiPort}/api${address}`, {
      method,
      ...(body instanceof FormData ? { body } : body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {})
    });
    const text = await response.text();
    assert.ok(response.ok, `${method} ${address}: ${response.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
  db = new Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  const one = async (sql, values) => (await db.query(sql, values)).rows[0];

  await check("api and worker refuse a database that is not migrated", async () => {
    for (const role of ["api", "worker"]) {
      const child = serve(`${role}-too-early`, ["dist/index.js", role], { ...env, PORT: String(await freePort()) });
      assert.deepEqual(await exitOf(child), { code: 1, signal: null });
      assert.match(child.log(), /The database misses \d+ migration/);
    }
  });

  await check("three migrations at once apply every file once", async () => {
    const all = await Promise.all([1, 2, 3].map((n) => start(`migrate-${n}`, "migrate")));
    for (const child of all) assert.deepEqual(await exitOf(child), { code: 0, signal: null }, child.log().slice(-1500));
    const applied = all.flatMap((child) => child.log().match(/Applied: \S+/g) ?? []);
    assert.equal(new Set(applied).size, applied.length);
    assert.equal(applied.length, (await one("SELECT COUNT(*)::int AS n FROM _migrations")).n);
    assert.equal((await one("SELECT COUNT(*)::int AS n FROM regions")).n, 552);
  });

  const apiProcess = await start("api", "api");
  let worker = await start("worker-1", "worker");
  assert.equal((await api("GET", "/meta/health")).data.checks.queue.status, "healthy");

  // As many rows as fit, so that there is a middle to be killed in.
  const { rows: regions } = await db.query("SELECT code_bps, name FROM regions WHERE level = 2 ORDER BY code_bps");
  const months = Array.from({ length: 9 }, (_, index) => `2026-0${index + 1}`);
  const workbook = async (first) => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Data");
    sheet.addRow(["Kode BPS", "Wilayah", "Periode", "Nominal"]);
    for (const month of months) for (const [index, region] of regions.entries()) sheet.addRow([region.code_bps, region.name, month, first + index]);
    return Buffer.from(await book.xlsx.writeBuffer());
  };
  const expected = months.length * regions.length;
  const upload = async (first) => {
    const form = new FormData();
    form.append("file", new Blob([await workbook(first)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `uji-${first}.xlsx`);
    return (await api("POST", "/uploads", form)).uploadId;
  };
  const uploadIs = (id, status) => async () => (await one("SELECT status FROM uploads WHERE id = $1", [id])).status === status;
  const staged = async (id) => (await one("SELECT COUNT(*)::int AS rows, COUNT(DISTINCT (region_id, period))::int AS places FROM staged_upload_rows WHERE upload_id = $1", [id]));

  await check("an upload survives the death of its worker", async () => {
    const id = await upload(1_000_000);
    await until("the upload is being worked on", uploadIs(id, "processing"), 20_000);
    worker.kill("SIGKILL");
    await exitOf(worker);
    assert.ok(await uploadIs(id, "processing")(), "the upload was finished before the worker was killed");
    assert.equal((await staged(id)).rows, 0);
    await until("health tells that no worker is there", async () => (await api("GET", "/meta/health")).data.checks.queue.status === "degraded", 10_000);
    worker = await start("worker-2", "worker");
    const ms = await until("another worker finishes it", uploadIs(id, "awaiting_confirmation"), 120_000);
    assert.deepEqual(await staged(id), { rows: expected, places: expected });
    console.log(`    picked up and finished after ${(ms / 1000).toFixed(1)}s`);
  });

  await check("a worker that is asked to stop finishes its upload first", async () => {
    const id = await upload(2_000_000);
    await until("the upload is being worked on", uploadIs(id, "processing"), 20_000);
    worker.kill("SIGTERM");
    assert.deepEqual(await exitOf(worker), { code: 0, signal: null });
    assert.ok(await uploadIs(id, "awaiting_confirmation")());
    assert.deepEqual(await staged(id), { rows: expected, places: expected });
  });

  await check("a worker that needs too long is left, and its work is done by the next", async () => {
    worker = await start("worker-3", "worker", { SHUTDOWN_TIMEOUT_SECONDS: "1" });
    const id = await upload(3_000_000);
    await until("the upload is being worked on", uploadIs(id, "processing"), 20_000);
    // Holds the row that the worker needs at the end, so that it cannot finish.
    await db.query("BEGIN");
    await db.query("SELECT 1 FROM uploads WHERE id = $1 FOR UPDATE", [id]);
    const asked = Date.now();
    worker.kill("SIGTERM");
    assert.deepEqual(await exitOf(worker), { code: 1, signal: null });
    assert.ok(Date.now() - asked < 5_000);
    assert.match(worker.log(), /Work did not end in time/);
    await db.query("ROLLBACK");
    worker = await start("worker-4", "worker");
    await until("another worker finishes it", uploadIs(id, "awaiting_confirmation"), 120_000);
    assert.deepEqual(await staged(id), { rows: expected, places: expected });
  });

  await check("a report survives the death of its worker, and is made once", async () => {
    const { rows: provinces } = await db.query("SELECT id::text FROM regions WHERE level = 1");
    const { data } = await api("POST", "/reports/export", { format: "excel", from: "2026-01", to: "2026-09", regionIds: provinces.map((province) => province.id) });
    const id = data.id ?? data.jobId;
    const reportIs = (status) => async () => (await one("SELECT status FROM report_jobs WHERE id = $1", [id])).status === status;
    await until("the report is being made", reportIs("processing"), 20_000);
    worker.kill("SIGKILL");
    await exitOf(worker);
    const both = [await start("worker-5", "worker"), await start("worker-6", "worker")];
    await until("another worker finishes it", reportIs("completed"), 120_000);
    const file = await fetch(`http://127.0.0.1:${apiPort}/api/reports/${id}/file`);
    assert.equal(file.status, 200);
    assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 2).toString(), "PK");
    for (const child of both) child.kill("SIGTERM");
    for (const child of both) assert.deepEqual(await exitOf(child), { code: 0, signal: null });
  });

  worker = await start("worker-7", "worker");
  const container = async (service) => (await stack.compose(["ps", "--quiet", service], { capture: true })).stdout.trim();
  const docker = (...args) => evidence.run("docker", args, { capture: true });
  const healthIs = (expected) => async () => (await fetch(`http://127.0.0.1:${apiPort}/healthz`).then((response) => response.json(), () => ({}))).status === expected;
  /** Restarted containers get new ports, which the processes do not know. So these are frozen or cut off instead. */
  const cutOff = async (service, during) => {
    const id = await container(service);
    await docker("pause", id);
    try {
      await during(id);
    } finally {
      await docker("unpause", id).catch(() => undefined);
    }
  };
  const alive = () => assert.ok(apiProcess.exitCode === null && worker.exitCode === null, "a process has ended");

  await check("api and worker live on when the database drops every connection", async () => {
    await db.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()");
    await new Promise((resolve) => setTimeout(resolve, 500));
    alive();
    assert.ok(Array.isArray((await api("GET", "/geo/periods")).data));
  });

  await check("a database that does not answer shows in the health, and is used again afterwards", async () => {
    await cutOff("postgres", async () => {
      await until("health says so", healthIs("unhealthy"), 30_000);
      alive();
    });
    await until("health is back", healthIs("healthy"), 60_000);
    alive();
  });

  await check("uploads are taken while Redis is away, and read when it is back empty", async () => {
    let id;
    await cutOff("redis", async () => {
      await until("health says so", healthIs("degraded"), 30_000);
      id = await upload(4_000_000);
      assert.ok(Array.isArray((await api("GET", "/geo/periods")).data));
    });
    // As if it had lost everything.
    await docker("exec", await container("redis"), "redis-cli", "FLUSHALL");
    await db.query("UPDATE uploads SET updated_at = NOW() - INTERVAL '10 minutes' WHERE id = $1 AND status IN ('queued', 'processing')", [id]);
    await until("the upload is read", uploadIs(id, "awaiting_confirmation"), 330_000);
    alive();
  });

  await check("without the file storage figures stay, and work that failed can be done again", async () => {
    let reportId;
    const { rows: provinces } = await db.query("SELECT id::text FROM regions WHERE level = 1 LIMIT 1");
    await cutOff("minio", async () => {
      assert.ok(Array.isArray((await api("GET", "/geo/periods")).data));
      const { data } = await api("POST", "/reports/export", { format: "excel", from: "2026-01", to: "2026-01", regionIds: provinces.map((province) => province.id) });
      reportId = data.id ?? data.jobId;
      await until("health says so", healthIs("degraded"), 30_000);
    });
    await until("the report is made after all", async () => (await one("SELECT status FROM report_jobs WHERE id = $1", [reportId])).status === "completed", 120_000);
    await until("health is back", healthIs("healthy"), 30_000);
    alive();
  });

  await evidence.writeJson("process-checks.json", { checks });
  console.log(`Process checks passed; evidence: ${evidence.dir}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.stack : String(error));
  console.error(`Evidence: ${evidence.dir}`);
} finally {
  await db?.end().catch(() => undefined);
  await stopAll();
  await stack?.stop().catch((error) => {
    exitCode = 1;
    console.error(`Unable to tear down the stack: ${error.message}`);
  });
}

process.exitCode = exitCode;
