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
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { createEvidence } from "./lib/isolated-stack.mjs";
import { check, httpsGet as get, productionStack } from "./lib/production-stack.mjs";

const MAILPIT = "axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721";

const evidence = await createEvidence("production");
const stack = await productionStack(evidence, { monitoring: true });
const { origin, env, settings, compose, up, script } = stack;

async function inspect() {
  const { stdout } = await compose(["ps", "--all", "--quiet"], { capture: true });
  const { stdout: json } = await evidence.run("docker", ["inspect", ...stdout.trim().split("\n")], { capture: true });
  return JSON.parse(json).map((container) => ({ service: container.Config.Labels["com.docker.compose.service"], container }));
}

let exitCode = 0;
try {
  await stack.setUp();
  await check("the scripts read .env as Compose does, whatever people write into it", async () => {
    const [odd, probe] = [path.join(evidence.dir, "odd.env"), path.join(evidence.dir, "odd.yml")];
    await writeFile(odd, `A=abc # note\nB=pa$$word\nC="dq$$x y"\nD='sq$$x # y'   # note\nE=trailing   \nF=a#b\nG=\nH="with spaces" # note\nI=windows\r\nJ="w q"\r\n`);
    const names = [..."ABCDEFGHIJ"];
    await writeFile(probe, `services: { x: { image: x, environment: { ALL: "${names.map((name) => `\${${name}}`).join("|")}" } } }\n`);
    const { stdout } = await evidence.run("docker", ["compose", "--env-file", odd, "--file", probe, "config", "--format", "json"], { capture: true });
    const { stdout: ours } = await evidence.run("sh", ["-c", `. scripts/lib/production.sh; for name in ${names.join(" ")}; do setting $name; printf '|'; done`], { env: { ...process.env, ENV_FILE: odd }, capture: true });
    // Compose writes $ as $$, so that its answer can be read again.
    assert.equal(ours, `${JSON.parse(stdout).services.x.environment.ALL.replaceAll("$$", "$")}|`);
  });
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
    const secrets = await Promise.all(["postgres_password", "storage_password", "auth_secret", "metrics_token", "backup_password"].map((name) => readFile(path.join(settings.SECRETS_DIR, name), "utf8")));
    for (const { service, container } of containers) {
      const { HostConfig: host, Config: config } = container;
      const published = Object.values(container.NetworkSettings.Ports ?? {}).flatMap((bindings) => bindings ?? []);
      // The dashboard is for whoever is on the server already.
      const outside = published.filter(({ HostIp }) => HostIp !== "127.0.0.1");
      assert.equal(outside.length > 0, service === "web", `${service} publishes ports`);
      assert.equal(published.length > 0, ["web", "grafana"].includes(service), `${service} publishes ports`);
      assert.equal(host.ReadonlyRootfs, true, `${service} can write to its own files`);
      assert.deepEqual(host.CapDrop, ["ALL"], service);
      assert.ok(host.SecurityOpt.includes("no-new-privileges:true"), service);
      // The first two give volumes to the right users and end. `alloy` may read the log files of Docker, which belong to root.
      if (!["volumes", "backup-volumes", "alloy"].includes(service)) assert.ok(config.User && !/^(0|root)\b/.test(config.User), `${service} runs as root`);
      assert.ok(container.RestartCount === 0 && !container.State.Restarting, `${service} stops again and again`);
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

  await check("the server cannot do more to its database than read and write rows", async () => {
    const ask = (sql) => evidence.run("docker", [...stack.serverCommand.slice(1), "-e", `const { Client } = require("pg"); require("./dist/config/load-environment"); (async () => { const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect(); console.log(JSON.stringify((await db.query(${JSON.stringify(sql)})).rows)); await db.end(); })().catch((error) => { console.log(error.code); process.exit(0); })`], { capture: true }).then(({ stdout }) => stdout.trim());
    assert.equal(await ask("SELECT current_user AS name, rolsuper AS super FROM pg_roles WHERE rolname = current_user"), '[{"name":"petakeu_app","super":false}]');
    assert.equal(await ask("ALTER TABLE audit_logs DISABLE TRIGGER ALL"), "42501");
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

  await check("the dashboard shows it: metrics, logs, traces and alerts", async () => {
    const password = await readFile(path.join(settings.SECRETS_DIR, "grafana_password"), "utf8");
    const grafana = async (address, body) => {
      const response = await fetch(`http://127.0.0.1:${settings.GRAFANA_PORT}${address}`, {
        headers: { Authorization: `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`, "Content-Type": "application/json" },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {})
      });
      const text = await response.text();
      assert.ok(response.ok, `${address}: ${response.status} ${text.slice(0, 500)}`);
      return JSON.parse(text);
    };
    /** Measuring happens twice a minute. */
    const eventually = async (what, probe) => {
      let last;
      for (let tries = 0; tries < 40; tries += 1) {
        try {
          return await probe();
        } catch (error) {
          last = error;
          await new Promise((resolve) => setTimeout(resolve, 3_000));
        }
      }
      throw new Error(`${what}: ${last.message}`);
    };
    const through = (source, address) => grafana(`/api/datasources/proxy/uid/${source}${address}`);
    await eventually("targets", async () => {
      const { data } = await through("prometheus", "/api/v1/targets?state=active");
      assert.deepEqual(data.activeTargets.map(({ labels, health }) => `${labels.job} ${health}`).sort(), ["petakeu-api up", "petakeu-worker up", "server up"]);
    });
    assert.equal((await through("prometheus", "/api/v1/alertmanagers")).data.activeAlertmanagers.length, 1);
    assert.ok((await through("prometheus", "/api/v1/rules")).data.groups.flatMap(({ rules }) => rules).every(({ health }) => health !== "err"));

    const { dashboard } = await grafana("/api/dashboards/uid/petakeu");
    const empty = await eventually("panels", async () => {
      const without = [];
      for (const panel of dashboard.panels) {
        const answer = await grafana("/api/ds/query", {
          from: "now-30m", to: "now",
          queries: panel.targets.map((target) => ({ ...target, datasource: panel.datasource, intervalMs: 30_000, maxDataPoints: 60 }))
        });
        for (const [refId, { error, frames }] of Object.entries(answer.results)) {
          assert.ok(!error, `${panel.title} ${refId}: ${error}`);
          if (!frames?.some((frame) => frame.data.values[0]?.length > 0)) without.push(panel.title);
        }
      }
      // Right after the start nothing was refused, no page has broken, and rates need two measurements.
      const expected = new Set(["Refused by a limit", "Warnings and errors", "Mails and reports"]);
      assert.deepEqual(without.filter((title) => !expected.has(title)), []);
      return without;
    });
    assert.ok(empty.length <= 5);

    const lines = await eventually("logs", async () => {
      const { data } = await through("loki", `/loki/api/v1/query_range?limit=500&query=${encodeURIComponent('{service="api"} |= "trace_id"')}`);
      assert.ok(data.result.length > 0, "no line with a trace");
      return data.result.flatMap(({ values }) => values.map(([, line]) => JSON.parse(line)));
    });
    const everything = JSON.stringify(lines);
    assert.ok(!/Bearer |petakeu_refresh=|kuda batu tangga/.test(everything), "a secret is in the log");
    await eventually("traces", async () => {
      const trace = await through("tempo", `/api/traces/${lines.find((line) => line.trace_id).trace_id}`);
      assert.match(JSON.stringify(trace), /petakeu-api/);
    });
  });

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

  await check("an alert arrives by e-mail, and never with a password in the open", async () => {
    const catcher = `${settings.COMPOSE_PROJECT_NAME}-catcher`;
    await evidence.run("docker", ["run", "--detach", "--name", catcher, "--network", `${settings.COMPOSE_PROJECT_NAME}_edge`, "--network-alias", "catcher", MAILPIT], { capture: true });
    try {
      const mail = { SMTP_HOST: "catcher", SMTP_PORT: "1025", EMAIL_FROM: "Petakeu <no-reply@contoh.go.id>", ALERT_EMAIL_TO: "it@contoh.go.id" };
      const restart = (more = {}) => compose(["up", "--detach", "--force-recreate", "--no-deps", "--wait", "alertmanager"], { env: { ...env, ...mail, ...more }, logFile: "up-alertmanager.log" });
      const alert = (name) => compose(["exec", "-T", "alertmanager", "amtool", "--alertmanager.url=http://127.0.0.1:9093", "alert", "add", name, "severity=critical", `--annotation=summary=${name} says hello`], { capture: true });
      const received = async () => JSON.parse((await evidence.run("docker", ["exec", catcher, "wget", "-q", "-O", "-", "http://127.0.0.1:8025/api/v1/messages"], { capture: true })).stdout).messages.map(({ Subject, To }) => `${To[0].Address}: ${Subject}`);
      const waitFor = async (what, probe) => {
        for (let tries = 0; tries < 60; tries += 1) {
          if (await probe()) return;
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
        throw new Error(`${what} did not happen`);
      };
      await restart();
      await alert("PlainRelay");
      await waitFor("the mail", async () => (await received()).includes("it@contoh.go.id: [Petakeu] PlainRelay says hello"));
      await restart({ SMTP_USER: "petakeu" });
      await alert("WithAccount");
      await waitFor("the refusal", async () => /STARTTLS/.test((await compose(["logs", "alertmanager"], { capture: true })).stdout));
      assert.equal((await received()).length, 1);
    } finally {
      await evidence.run("docker", ["rm", "--force", catcher], { capture: true });
    }
  });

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
    const { stdout: readable } = await evidence.run("sh", ["-c", `grep -rl -e "Kota Makassar" -e "operator@contoh.go.id" "${settings.BACKUP_DIR}" | wc -l`], { capture: true });
    assert.equal(readable.trim(), "0");
  });

  await check("an empty server with other secrets gets everything back from it", async () => {
    await compose(["down", "--volumes"], { logFile: "down-volumes.log" });
    const former = await readFile(path.join(settings.SECRETS_DIR, "auth_secret"), "utf8");
    for (const name of await readdir(settings.SECRETS_DIR)) if (name !== "backup_password") await rm(path.join(settings.SECRETS_DIR, name), { force: true });
    await script("setup-production.sh", ["localhost"], { logFile: "setup-again.log" });
    await up("up-empty.log");
    assert.equal(await stack.sql("SELECT COUNT(*) FROM users"), "0");
    await script("restore.sh", ["--yes", "--no-backup"], { logFile: "restore.log" });
    assert.deepEqual(await contents(), before);
    // The former database stays until somebody removes it.
    assert.match(await stack.sql("SELECT string_agg(datname, ',') FROM pg_database"), /petakeu_before_\d{14}/);
    assert.equal(await readFile(path.join(settings.SECRETS_DIR, "auth_secret_previous"), "utf8"), former);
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
