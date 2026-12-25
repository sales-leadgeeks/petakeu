#!/usr/bin/env node

/**
 * Starts docker-compose.prod.yml the way docs/deployment-guide.md says, on
 * random ports and with secrets of its own, and looks at it from all sides:
 * what it publishes, whom its containers run as, what they reveal, and whether
 * people can do their work. Then it removes everything again.
 *
 * PETAKEU_SKIP_BUILD=1 uses the images `:local` that are there.
 */

import assert from "node:assert/strict";
import { readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";

import { createEvidence } from "./lib/isolated-stack.mjs";
import { check, httpsGet as get, productionStack } from "./lib/production-stack.mjs";

const evidence = await createEvidence("production");
const stack = await productionStack(evidence);
const { origin, env, compose, up, script } = stack;

async function inspect() {
  const { stdout } = await compose(["ps", "--all", "--quiet"], { capture: true });
  const { stdout: json } = await evidence.run("docker", ["inspect", ...stdout.trim().split("\n")], { capture: true });
  return JSON.parse(json).map((container) => ({ service: container.Config.Labels["com.docker.compose.service"], container }));
}

let exitCode = 0;
try {
  await script("setup-production.sh", ["localhost"], { logFile: "setup.log" });
  if (process.env.PETAKEU_SKIP_BUILD !== "1") {
    await check("the images are built", () => compose(["build"], { logFile: "build.log" }));
  }
  await check("the stack starts from nothing", () => up("up.log"));

  await compose(["cp", "web:/data/caddy/pki/authorities/local/root.crt", path.join(evidence.dir, "root.crt")], { logFile: "cp.log" });
  const ca = await readFile(path.join(evidence.dir, "root.crt"));
  await check("it answers over HTTPS and says that it is well", async () => {
    const health = await get(`${origin}/healthz`, ca);
    assert.deepEqual([health.status, JSON.parse(health.body)], [200, { status: "healthy" }]);
    const page = await get(`${origin}/`, ca);
    assert.match(page.body, /<div id="root">/);
    assert.match(String(page.headers["content-security-policy"]), /default-src 'none'/);
    assert.equal((await get(`${origin}/api/users`, ca)).status, 401);
  });

  await check("only the web container is published, and none is privileged", async () => {
    const containers = await inspect();
    const secrets = await Promise.all(["postgres_password", "storage_password", "auth_secret", "metrics_token", "backup_password"].map((name) => readFile(path.join(env.SECRETS_DIR, name), "utf8")));
    for (const { service, container } of containers) {
      const { HostConfig: host, Config: config } = container;
      const published = Object.values(container.NetworkSettings.Ports ?? {}).filter(Boolean);
      assert.equal(published.length > 0, service === "web", `${service} publishes ports`);
      assert.equal(host.ReadonlyRootfs, true, `${service} can write to its own files`);
      assert.deepEqual(host.CapDrop, ["ALL"], service);
      assert.ok(host.SecurityOpt.includes("no-new-privileges:true"), service);
      if (service !== "volumes") assert.ok(config.User && !/^(0|root)\b/.test(config.User), `${service} runs as root`);
      assert.ok(host.Memory > 0, `${service} has no memory limit`);
      assert.equal(host.LogConfig.Config["max-size"], "10m", service);
      const visible = JSON.stringify(container);
      assert.ok(!secrets.some((secret) => visible.includes(secret)), `${service} shows a secret in docker inspect`);
    }
    // The database cannot reach the outside, and the browser cannot reach the database.
    const from = (service, script) => compose(["exec", "-T", service, ...script], { capture: true }).then(() => true, () => false);
    const connect = (host, port) => ["node", "-e", `require("net").connect({host:"${host}",port:${port},timeout:3000}).on("connect",()=>process.exit(0)).on("timeout",()=>process.exit(1)).on("error",()=>process.exit(1))`];
    assert.equal(await from("api", connect("postgres", 5432)), true);
    assert.equal(await from("browser", connect("postgres", 5432)), false);
    assert.equal(await from("browser", connect("api", 4000)), false);
    assert.equal(await from("browser", connect("petakeu-web", 8081)), true);
  });

  await check("every role can do its work", () =>
    evidence.run("pnpm", ["--filter", "@petakeu/web", "exec", "playwright", "test", "--config", "playwright.fullstack.config.ts", "journey", ...process.argv.slice(2)], {
      logFile: "journey.log",
      env: {
        ...process.env,
        PETAKEU_E2E_BASE_URL: origin,
        PETAKEU_E2E_EVIDENCE_DIR: evidence.dir,
        PETAKEU_E2E_SERVER_COMMAND: JSON.stringify(stack.serverCommand)
      }
    }));

  /** Rows, sums and stored files. */
  const contents = async () => {
    const rows = await stack.sql(`
      SELECT 'payments', COUNT(*), SUM(gross_amount)::text FROM payments UNION ALL SELECT 'figures', COUNT(*), SUM(net_amount)::text FROM mv_payments_with_cut
      UNION ALL SELECT 'targets', COUNT(*), SUM(target)::text FROM revenue_targets UNION ALL SELECT 'users', COUNT(*), md5(string_agg(email || password_hash, ',' ORDER BY id)) FROM users
      UNION ALL SELECT 'reports', COUNT(*), md5(string_agg(file_key, ',' ORDER BY id)) FROM report_jobs UNION ALL SELECT 'audit', COUNT(*), '' FROM audit_logs WHERE event NOT LIKE 'auth.%'
      ORDER BY 1`);
    const { stdout: files } = await compose(["exec", "-T", "backup", "sh", "-c", "cd /storage && find uploads reports -type f | sort | xargs sha256sum"], { capture: true });
    return { rows: rows.split("\n"), files: files.trim().split("\n") };
  };
  const before = await contents();
  assert.ok(before.rows.length === 6 && before.files.length >= 4, JSON.stringify(before));

  await check("it comes back with its data after a full stop", async () => {
    await compose(["down"], { logFile: "down.log" });
    await up("up-again.log");
    assert.deepEqual(await contents(), before);
    assert.equal((await get(`${origin}/healthz`, ca)).status, 200);
  });

  await check("a backup is made, encrypted and recorded", async () => {
    await compose(["exec", "-T", "backup", "petakeu-backup", "run"], { logFile: "backup.log" });
    await compose(["exec", "-T", "backup", "petakeu-backup", "check"], { logFile: "backup-check.log" });
    assert.equal(await stack.sql("SELECT bool_and(ok), COUNT(*) > 0 FROM backup_runs"), "t|t");
    const { stdout: readable } = await evidence.run("sh", ["-c", `grep -rl -e "Kota Makassar" -e "operator@contoh.go.id" "${env.BACKUP_DIR}" | wc -l`], { capture: true });
    assert.equal(readable.trim(), "0");
  });

  await check("an empty server with other secrets gets everything back from it", async () => {
    await compose(["down", "--volumes"], { logFile: "down-volumes.log" });
    const former = await readFile(path.join(env.SECRETS_DIR, "auth_secret"), "utf8");
    for (const name of await readdir(env.SECRETS_DIR)) if (name !== "backup_password") await rm(path.join(env.SECRETS_DIR, name), { force: true });
    await script("setup-production.sh", ["localhost"], { logFile: "setup-again.log" });
    await up("up-empty.log");
    assert.equal(await stack.sql("SELECT COUNT(*) FROM users"), "0");
    await script("restore.sh", ["--yes", "--no-backup"], { logFile: "restore.log" });
    assert.deepEqual(await contents(), before);
    // The former database stays until somebody removes it.
    assert.match(await stack.sql("SELECT string_agg(datname, ',') FROM pg_database"), /petakeu_before_\d{14}/);
    assert.equal(await readFile(path.join(env.SECRETS_DIR, "auth_secret_previous"), "utf8"), former);
    const health = await compose(["exec", "-T", "api", "node", "-e", "fetch('http://127.0.0.1:4000/healthz').then(async (r) => console.log(await r.text()))"], { capture: true });
    assert.match(health.stdout, /"healthy"/);
  });
  console.log(`The production stack works; evidence: ${evidence.dir}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.stack : String(error));
  console.error(`Evidence: ${evidence.dir}`);
} finally {
  await stack.remove().catch((error) => {
    exitCode = 1;
    console.error(`Unable to remove the stack: ${error.message}`);
  });
}

process.exitCode = exitCode;
