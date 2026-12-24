/**
 * A disposable PostgreSQL/PostGIS + Redis + object storage Compose project.
 * The unique project name and random host ports keep it away from developer
 * services; `stop()` removes the containers and their volumes.
 */

import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const composeFile = path.join(rootDir, "docker-compose.integration.yml");

/**
 * Creates the evidence directory and returns helpers bound to it. Command
 * output goes to `logFile` there; a non-zero exit rejects with the output.
 */
export async function createEvidence(label) {
  const runId = `${Date.now()}-${process.pid}`;
  const dir = path.resolve(
    process.env.INTEGRATION_EVIDENCE_DIR ?? path.join(rootDir, ".r4-evidence", `${label}-${runId}`)
  );
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);

  function run(command, args, { capture = false, logFile, env = process.env } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: rootDir,
        env,
        stdio: capture || logFile ? ["ignore", "pipe", "pipe"] : "inherit"
      });
      let stdout = "";
      let output = "";
      child.stdout?.on("data", (chunk) => {
        stdout += chunk;
        output += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        output += chunk;
      });
      child.once("error", reject);
      child.once("close", async (code, signal) => {
        if (logFile) await writeFile(path.join(dir, logFile), output, { mode: 0o600 });
        if (code !== 0) {
          reject(new Error(`${[command, ...args].join(" ")} exited with ${signal ?? code}\n${output}`));
          return;
        }
        resolve({ stdout, output });
      });
    });
  }

  return {
    dir,
    runId,
    run,
    writeJson: (filename, value) =>
      writeFile(path.join(dir, filename), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  };
}

export async function startStack(evidence) {
  const projectName = `petakeu-it-${evidence.runId}`;
  const compose = (args, options = {}) =>
    evidence.run(
      "docker",
      ["compose", "--project-name", projectName, "--file", composeFile, ...args],
      options
    );
  const stop = async () => {
    try {
      await compose(["logs", "--no-color"], { logFile: "compose.log" });
    } finally {
      await compose(["down", "--volumes", "--remove-orphans"], { logFile: "compose-down.log" });
    }
  };

  try {
    await compose(["up", "--detach", "--wait", "--wait-timeout", "120"], { logFile: "compose-up.log" });
    const port = async (service, containerPort) => {
      const { stdout } = await compose(["port", service, String(containerPort)], { capture: true });
      const match = stdout.trim().match(/:(\d+)\s*$/m);
      if (!match) throw new Error(`Unable to discover host port for ${service}:${containerPort}`);
      return Number(match[1]);
    };
    const [postgres, redis, storage] = await Promise.all([
      port("postgres", 5432),
      port("redis", 6379),
      port("minio", 9000)
    ]);
    return {
      projectName,
      ports: { postgres, redis, storage },
      compose,
      stop,
      env: {
        ...process.env,
        OTEL_SDK_DISABLED: "true",
        AUTH_DISABLED: "false",
        AUTH_SECRET: "petakeu-integration-secret-012345678901234567890",
        DATABASE_URL: `postgresql://petakeu:petakeu-integration@127.0.0.1:${postgres}/petakeu`,
        REDIS_URL: `redis://127.0.0.1:${redis}`,
        STORAGE_ENDPOINT: `http://127.0.0.1:${storage}`,
        STORAGE_ACCESS_KEY: "petakeu-integration",
        STORAGE_SECRET_KEY: "petakeu-integration-storage",
        STORAGE_BUCKET: "uploads",
        STORAGE_REPORTS_BUCKET: "reports"
      }
    };
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
}
