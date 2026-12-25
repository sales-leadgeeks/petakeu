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
import { readFile } from "node:fs/promises";
import https from "node:https";
import path from "node:path";

import { createEvidence, rootDir } from "./lib/isolated-stack.mjs";
import { freePort } from "./lib/processes.mjs";

const evidence = await createEvidence("production");
const [httpPort, httpsPort] = [await freePort(), await freePort()];
const origin = `https://localhost:${httpsPort}`;
const project = `petakeu-prod-${evidence.runId}`;
const envFile = path.join(evidence.dir, "production.env");
const env = {
  ...process.env,
  SECRETS_DIR: path.join(evidence.dir, "secrets"),
  ENV_FILE: envFile,
  HTTP_PORT: String(httpPort),
  HTTPS_PORT: String(httpsPort),
  APP_PUBLIC_URL: origin,
  PETAKEU_VERSION: "local"
};
const composeArgs = ["compose", "--project-name", project, "--env-file", envFile, "--file", path.join(rootDir, "docker-compose.prod.yml")];
const compose = (args, options = {}) => evidence.run("docker", [...composeArgs, ...args], { env, ...options });

async function check(name, run) {
  const start = Date.now();
  await run();
  console.log(`  ✓ ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
}

/** Checks the certificate against the authority that the stack made for itself. */
function get(url, ca) {
  return new Promise((resolve, reject) => {
    https.get(url, { ca }, (response) => {
      let body = "";
      response.on("data", (part) => { body += part; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on("error", reject);
  });
}

async function inspect() {
  const { stdout } = await compose(["ps", "--all", "--quiet"], { capture: true });
  const { stdout: json } = await evidence.run("docker", ["inspect", ...stdout.trim().split("\n")], { capture: true });
  return JSON.parse(json).map((container) => ({ service: container.Config.Labels["com.docker.compose.service"], container }));
}

let exitCode = 0;
try {
  await evidence.run("scripts/setup-production.sh", ["localhost"], { env, logFile: "setup.log" });
  if (process.env.PETAKEU_SKIP_BUILD !== "1") {
    await check("the images are built", () => compose(["build"], { logFile: "build.log" }));
  }
  await check("the stack starts from nothing", () => compose(["up", "--detach", "--wait", "--wait-timeout", "300", "--no-build"], { logFile: "up.log" }));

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
    const secrets = await Promise.all(["postgres_password", "storage_password", "auth_secret", "metrics_token"].map((name) => readFile(path.join(env.SECRETS_DIR, name), "utf8")));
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
        PETAKEU_E2E_SERVER_COMMAND: JSON.stringify(["env", ...Object.entries({ SECRETS_DIR: env.SECRETS_DIR, APP_PUBLIC_URL: origin, HTTP_PORT: env.HTTP_PORT, HTTPS_PORT: env.HTTPS_PORT, PETAKEU_VERSION: "local" }).map(([name, value]) => `${name}=${value}`), "docker", ...composeArgs, "exec", "-T", "api", "node"])
      }
    }));

  await check("it comes back with its data after a full stop", async () => {
    const count = async () => (await compose(["exec", "-T", "postgres", "psql", "-U", "petakeu", "-At", "-c", "SELECT (SELECT COUNT(*) FROM payments), (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM report_jobs)"], { capture: true })).stdout.trim();
    const before = await count();
    assert.match(before, /^[1-9]\d*\|[1-9]\d*\|[1-9]\d*$/);
    await compose(["down"], { logFile: "down.log" });
    await compose(["up", "--detach", "--wait", "--wait-timeout", "300", "--no-build"], { logFile: "up-again.log" });
    assert.equal(await count(), before);
    assert.equal((await get(`${origin}/healthz`, ca)).status, 200);
  });
  console.log(`The production stack works; evidence: ${evidence.dir}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.stack : String(error));
  console.error(`Evidence: ${evidence.dir}`);
} finally {
  await compose(["logs", "--no-color", "--timestamps"], { logFile: "compose.log" }).catch(() => undefined);
  await compose(["down", "--volumes", "--remove-orphans"], { logFile: "compose-down.log" }).catch((error) => {
    exitCode = 1;
    console.error(`Unable to remove the stack: ${error.message}`);
  });
}

process.exitCode = exitCode;
