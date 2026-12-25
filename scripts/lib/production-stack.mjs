/** docker-compose.prod.yml with a project name, ports, secrets and backups of its own, for the tests. */

import { appendFile, mkdir } from "node:fs/promises";
import https from "node:https";
import path from "node:path";

import { rootDir } from "./isolated-stack.mjs";
import { freePort } from "./processes.mjs";

export async function productionStack(evidence, { root = rootDir, version = "local", monitoring = false } = {}) {
  const [httpPort, httpsPort, grafanaPort] = [await freePort(), await freePort(), await freePort()];
  const origin = `https://localhost:${httpsPort}`;
  /** In the settings file and nowhere else, as an operator has them. Scripts that look for them in their environment only would find nothing. */
  const settings = {
    COMPOSE_PROJECT_NAME: `petakeu-prod-${evidence.runId}`,
    SECRETS_DIR: path.join(evidence.dir, "secrets"),
    // The journeys of the tests sign in with a password.
    REQUIRE_ADMIN_TWO_FACTOR: "false",
    BACKUP_DIR: path.join(evidence.dir, "backups"),
    HTTP_PORT: String(httpPort),
    HTTPS_PORT: String(httpsPort),
    APP_PUBLIC_URL: origin,
    PETAKEU_VERSION: version,
    ...(monitoring ? { COMPOSE_PROFILES: "monitoring", GRAFANA_PORT: String(grafanaPort), OTEL_EXPORTER_OTLP_ENDPOINT: "http://tempo:4318" } : {})
  };
  const envFile = path.join(evidence.dir, "production.env");
  const env = { ...process.env, ENV_FILE: envFile };
  const args = ["compose", "--env-file", envFile, "--file", path.join(root, "docker-compose.prod.yml")];
  const compose = (rest, options = {}) => evidence.run("docker", [...args, ...rest], { env, ...options });
  await mkdir(settings.BACKUP_DIR, { recursive: true });

  return {
    origin, settings, env, compose,
    /** scripts/setup-production.sh, and then the settings above. */
    async setUp(logFile = "setup.log") {
      await evidence.run(path.join(root, "scripts/setup-production.sh"), ["localhost"], { env: { ...env, SECRETS_DIR: settings.SECRETS_DIR }, logFile });
      await appendFile(envFile, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(""));
    },
    script: (name, rest, options = {}) => evidence.run(path.join(root, "scripts", name), rest, { env, ...options }),
    /** Runs `node …` in the api container, for tools that want a command. */
    serverCommand: ["docker", ...args, "exec", "-T", "api", "node"],
    up: (logFile) => compose(["up", "--detach", "--wait", "--wait-timeout", "300", "--no-build"], { logFile }),
    sql: async (query) => (await compose(["exec", "-T", "postgres", "psql", "-U", "petakeu", "-At", "-c", query], { capture: true })).stdout.trim(),
    async remove() {
      await compose(["logs", "--no-color", "--timestamps"], { logFile: "compose.log" }).catch(() => undefined);
      await compose(["--profile", "restore", "--profile", "monitoring", "down", "--volumes", "--remove-orphans"], { logFile: "compose-down.log" });
    }
  };
}

/** Checks the certificate against `ca`, the authority that the stack made for itself. */
export function httpsGet(url, ca) {
  return new Promise((resolve, reject) => {
    https.get(url, { ca, agent: false }, (response) => {
      let body = "";
      response.on("data", (part) => { body += part; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on("error", reject);
  });
}

export async function check(name, run) {
  const start = Date.now();
  await run();
  console.log(`  ✓ ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
}
