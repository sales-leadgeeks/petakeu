#!/usr/bin/env node

/**
 * Measures the budgets of docs/performance.md: the built server and web app with
 * five years of invented figures for all regions. Everything that a small server
 * would run shares two processors (Linux, with `taskset`); the visitors have the
 * others.
 *
 *   pnpm test:performance [--months 60] [--users 50] [--seconds 30]
 *
 * Needs Docker, a build (or PETAKEU_SKIP_BUILD=1 with one that is there), and
 * about five minutes. Numbers of a busy computer say little.
 */

import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import path from "node:path";

import { createEvidence, rootDir, startStack } from "./lib/isolated-stack.mjs";
import { freePort, processes } from "./lib/processes.mjs";

const option = (name, usual) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : usual);
const [MONTHS, USERS, SECONDS] = [option("--months", 60), option("--users", 50), option("--seconds", 30)];
const LAST = "2026-11";
const CPUS = process.env.PETAKEU_PERF_CPUS ?? "0,1";
const CADDY = "caddy:2.11-alpine";
/** What Lighthouse calls slow 4G, with a processor four times slower than this one. */
const NETWORK = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
const CPU_SLOWDOWN = 4;

const web = createRequire(path.join(rootDir, "apps/web/package.json"));
const server = createRequire(path.join(rootDir, "apps/server/package.json"));
const evidence = await createEvidence("performance");
const { serve, waitFor, stopAll } = processes(evidence);
const results = [];
const at = (values, share) => values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function note(what, budget, measured, unit, detail = "") {
  const ok = measured <= budget;
  results.push({ what, budget, measured, unit, detail, ok });
  console.log(`  ${ok ? "✓" : "✗"} ${what}: ${Math.round(measured)} ${unit} of ${budget} ${detail}`);
}

let stack;
let exitCode = 0;
let caddy;
try {
  if (process.env.PETAKEU_SKIP_BUILD !== "1") await evidence.run("pnpm", ["build"], { env: { ...process.env, VITE_API_BASE_URL: "/api", VITE_USE_MSW: "false" }, logFile: "build.log" });
  stack = await startStack(evidence);
  for (const service of ["postgres", "redis", "minio"]) {
    const { stdout } = await stack.compose(["ps", "--quiet", service], { capture: true });
    await evidence.run("docker", ["update", "--cpuset-cpus", CPUS, stdout.trim()], { capture: true });
  }
  const [apiPort, workerPort, webPort] = await Promise.all([freePort(), freePort(), freePort()]);
  const origin = `http://localhost:${webPort}`;
  const env = { ...stack.env, PORT: String(apiPort), APP_PUBLIC_URL: origin, LOG_LEVEL: "warn", NODE_ENV: "development" };
  await evidence.run("node", ["apps/server/dist/index.js", "migrate"], { env, logFile: "migrate.log" });
  const start = performance.now();
  await evidence.run("node", ["apps/server/dist/cli/demo-data.js", "--until", LAST, "--months", String(MONTHS)], { env, logFile: "demo-data.log" });
  const { Client } = server("pg");
  const db = new Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  await db.query("ANALYZE");
  const { rows: [size] } = await db.query("SELECT (SELECT COUNT(*) FROM payments)::int AS payments, (SELECT COUNT(*) FROM revenue_targets)::int AS targets, (SELECT COUNT(DISTINCT region_id) FROM payments)::int AS regions");
  console.log(`  ${size.payments} payments and ${size.targets} targets of ${size.regions} regions in ${MONTHS} months, made in ${Math.round((performance.now() - start) / 1000)} s`);
  const { rows: provinces } = await db.query("SELECT id::text FROM regions WHERE level = 1 ORDER BY code_bps");

  const limited = async (...options) => {
    const child = serve(...options);
    await evidence.run("taskset", ["--all-tasks", "--cpu-list", "--pid", CPUS, String(child.pid)], { capture: true });
    return child;
  };
  const api = await limited("api", ["dist/index.js", "api"], { ...env, NODE_ENV: "production" });
  const worker = await limited("worker", ["dist/index.js", "worker"], { ...env, NODE_ENV: "production", PORT: String(workerPort) });
  await Promise.all([waitFor(`http://127.0.0.1:${apiPort}/ready`, api), waitFor(`http://127.0.0.1:${workerPort}/ready`, worker)]);

  const { stdout: invitation } = await evidence.run("node", ["apps/server/dist/cli/create-admin.js", "--email", "dewi@contoh.go.id", "--name", "Dewi Lestari"], { env, capture: true });
  const token = /#token=(\S+)/.exec(invitation)[1];
  const password = "kuda batu tangga";
  const base = `http://127.0.0.1:${apiPort}/api`;
  const json = { "content-type": "application/json" };
  const accepted = await fetch(`${base}/auth/accept-invite`, { method: "POST", headers: json, body: JSON.stringify({ token, name: "Dewi Lestari", password }) });
  if (!accepted.ok) throw new Error(`accept-invite: ${accepted.status} ${await accepted.text()}`);
  let headers = { authorization: `Bearer ${(await accepted.json()).data.accessToken}` };

  const ask = async (address, init = {}) => {
    const begin = performance.now();
    const response = await fetch(base + address, { ...init, headers: { ...headers, ...init.headers } });
    const body = await response.arrayBuffer();
    if (!response.ok) throw new Error(`${address}: ${response.status} ${Buffer.from(body).toString().slice(0, 300)}`);
    return { ms: performance.now() - begin, body };
  };
  /** Everyone asks, reads for about a second, and asks again. */
  const crowd = async (address) => {
    const times = [];
    const end = performance.now() + SECONDS * 1000;
    await Promise.all(Array.from({ length: USERS }, async (_, user) => {
      await sleep(Math.random() * 1000);
      for (let turn = 0; performance.now() < end; turn += 1) {
        times.push((await ask(address(user, turn))).ms);
        await sleep(500 + Math.random() * 1000);
      }
    }));
    return times;
  };
  const forget = () => stack.compose(["exec", "-T", "redis", "redis-cli", "FLUSHALL"], { capture: true });
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const months = Array.from({ length: 24 }, (_, index) => {
    const month = 2026 * 12 + 10 - index;
    return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
  });
  /** Someone at work: often the last month and the whole country, now and then another month or province. */
  const filters = () => {
    const month = Math.random() < 0.6 ? LAST : pick(months);
    const from = Math.random() < 0.5 ? `${month.slice(0, 4)}-01` : month;
    return `period=${month}&from=${from}&to=${month}${Math.random() < 0.4 ? `&provinceIds=${pick(provinces).id}` : ""}${Math.random() < 0.3 ? `&revenueTypes=${pick(["pkb", "bbnkb", "pbb_p2", "bphtb"])}` : ""}${Math.random() < 0.2 ? "&amountBasis=net" : ""}`;
  };
  const summary = (times) => `(median ${Math.round(at(times, 0.5))}, slowest ${Math.round(Math.max(...times))}, ${times.length} requests of ${USERS} people)`;

  for (const [what, address, budget] of [["Ranking", () => `/analytics/rankings?${filters()}`, 200], ["Matrix", () => `/analytics/reporting-matrix?${filters()}`, 200], ["Overview", () => `/analytics/overview?${filters()}`, 1000]]) {
    await forget();
    const times = await crowd(address);
    note(`${what}, p95`, budget, at(times, 0.95), "ms", summary(times));
  }
  const warm = await crowd(() => `/geo/choropleth?period=${LAST}&cmp=yoy&geometry=0`);
  note("Map of the country, cached, p95", 300, at(warm, 0.95), "ms", summary(warm));
  for (const [what, address] of [["Map of the country", (month) => `/geo/choropleth?period=${month}&cmp=yoy&geometry=0`], ["Ranking", (month) => `/analytics/rankings?period=${month}&from=${month.slice(0, 4)}-01&to=${month}`], ["Matrix of a year", (month) => `/analytics/reporting-matrix?period=${month}&from=${month.slice(0, 4)}-01&to=${month}`], ["Overview of a year", (month) => `/analytics/overview?period=${month}&from=${month.slice(0, 4)}-01&to=${month}&cmp=yoy`], ["Forecast", (month) => `/analytics/forecast?period=${month}`]]) {
    const times = [];
    for (const month of months) {
      await forget();
      times.push((await ask(address(month))).ms);
    }
    note(`${what}, not cached, p95`, 1000, at(times, 0.95), "ms", `(median ${Math.round(at(times, 0.5))})`);
  }

  const ExcelJS = server("exceljs");
  const { rows: regions } = await db.query("SELECT code_bps AS code, name FROM regions WHERE level = 2 ORDER BY code_bps LIMIT 500");
  const imports = [];
  for (let round = 0; round < 5; round += 1) {
    const book = new ExcelJS.Workbook();
    book.addWorksheet("Data").addRows([["Kode BPS", "Wilayah", "Periode", "Jenis", "Nominal"], ...regions.map(({ code, name }, index) => [code, name, LAST, "PKB", 1_000_000_000 + index * 1000 + round])]);
    const form = new FormData();
    form.append("file", new Blob([Buffer.from(await book.xlsx.writeBuffer())]), `setoran-${round}.xlsx`);
    const begin = performance.now();
    const { uploadId } = JSON.parse(Buffer.from((await ask("/uploads", { method: "POST", body: form })).body).toString());
    for (;;) {
      const { data } = JSON.parse(Buffer.from((await ask(`/uploads/${uploadId}`)).body).toString());
      if (data.status === "awaiting_confirmation") break;
      if (data.status === "failed") throw new Error("the import failed");
      await sleep(25);
    }
    await ask(`/uploads/${uploadId}/rows?pageSize=1000`);
    imports.push(performance.now() - begin);
    await ask(`/uploads/${uploadId}/cancel`, { method: "POST" });
  }
  note("Import of 500 rows until they are on screen", 3000, Math.max(...imports), "ms", `(median ${Math.round(at(imports, 0.5))})`);

  // The web app behind the web server that production uses, with its compression and headers.
  caddy = (await evidence.run("docker", ["run", "--detach", "--network", "host", "--cpuset-cpus", CPUS, "--env", `SITE_ADDRESS=http://localhost:${webPort}`, "--env", `API_UPSTREAM=127.0.0.1:${apiPort}`,
    "--volume", `${path.join(rootDir, "apps/web/dist")}:/srv:ro`, "--volume", `${path.join(rootDir, "apps/web/Caddyfile")}:/etc/caddy/Caddyfile:ro`, CADDY], { capture: true })).stdout.trim();
  await waitFor(origin, api);
  // The banner that says so is the largest text of the page, and no real server has it.
  await db.query("UPDATE uploads SET created_by = 'system:performance' WHERE created_by = 'system:demo'");
  await forget();
  const { chromium } = web("@playwright/test");
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
  const paints = [];
  let scripts = 0;
  for (let round = 0; round < 5; round += 1) {
    const context = await browser.newContext({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true });
    // Another company's servers are not measured, and may not be reached from here.
    await context.route(/tile\.openstreetmap\.org|basemaps\.cartocdn\.com/, (route) => route.abort());
    await context.request.post(`${origin}/api/auth/login`, { data: { email: "dewi@contoh.go.id", password } });
    const page = await context.newPage();
    const devtools = await context.newCDPSession(page);
    await devtools.send("Network.enable");
    await devtools.send("Network.emulateNetworkConditions", NETWORK);
    await devtools.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
    let bytes = 0;
    const isScript = new Set();
    devtools.on("Network.responseReceived", ({ requestId, type }) => { if (type === "Script") isScript.add(requestId); });
    devtools.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => { if (isScript.has(requestId)) bytes += encodedDataLength; });
    await page.addInitScript(() => {
      window.lcp = 0;
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) { window.lcp = entry.startTime; window.lcpElement = entry.element?.outerHTML.slice(0, 160); } }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    await page.goto(`${origin}/map`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    const { lcp, element } = await page.evaluate(() => ({ lcp: window.lcp, element: window.lcpElement }));
    paints.push(lcp);
    scripts = Math.max(scripts, bytes);
    if (round === 0) console.log(`    largest element: ${element}`);
    await context.close();
  }
  await browser.close();
  note("First load of /map, largest paint", 2500, at(paints, 0.5), "ms", `(median of 5; slowest ${Math.round(Math.max(...paints))})`);
  note("Scripts of /map, compressed", 250, scripts / 1024, "kB");

  await db.end();
  await evidence.writeJson("results.json", { months: MONTHS, users: USERS, size, results });
  const cpu = /model name\s*: (.+)/.exec(await readFile("/proc/cpuinfo", "utf8").catch(() => ""))?.[1] ?? "unknown";
  await writeFile(path.join(evidence.dir, "results.md"), [`Two processors (${cpu}), ${size.payments.toLocaleString("en")} payments of ${size.regions} regions in ${MONTHS} months.`, "", "| What | Budget | Measured | |", "|---|---|---|---|", ...results.map(({ what, budget, measured, unit, detail }) => `| ${what} | ${budget} ${unit} | **${Math.round(measured)} ${unit}** | ${detail.replace(/^\(|\)$/g, "")} |`), ""].join("\n"));
  if (results.some(({ ok }) => !ok)) throw new Error("Not every budget is met");
  console.log(`Every budget is met; table: ${path.join(evidence.dir, "results.md")}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.stack : String(error));
  console.error(`Evidence: ${evidence.dir}`);
} finally {
  if (caddy) await evidence.run("docker", ["rm", "--force", caddy], { capture: true }).catch(() => undefined);
  await stopAll();
  await stack?.stop().catch((error) => console.error(error.message));
}

process.exitCode = exitCode;
