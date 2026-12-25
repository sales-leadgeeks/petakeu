#!/usr/bin/env node

/**
 * Run the real PostgreSQL/PostGIS, Redis, object storage and BullMQ
 * integration gate against a disposable Compose project. The unit tests run
 * along, because coverage is that of both together.
 */

import { readdir } from "node:fs/promises";
import path from "node:path";

import { composeFile, createEvidence, rootDir, startStack } from "./lib/isolated-stack.mjs";

const evidence = await createEvidence("integration");
const { dir: evidenceDir, run: runCommand, writeJson } = evidence;

let stack;
let exitCode = 0;

try {
  stack = await startStack(evidence);
  const { compose, projectName, ports } = stack;
  const integrationEnv = { ...stack.env, NODE_ENV: "test", PETAKEU_INTEGRATION: "1" };

  await writeJson("run-manifest.json", {
    projectName,
    composeFile,
    ports,
    migrationCommand: "pnpm --filter @petakeu/server migrate (twice)",
    integrationCommand: "vitest, all tests of the server, with coverage"
  });

  await runCommand("pnpm", ["--filter", "@petakeu/server", "migrate"], {
    env: integrationEnv,
    logFile: "migrate-first.log"
  });
  await runCommand("pnpm", ["--filter", "@petakeu/server", "migrate"], {
    env: integrationEnv,
    logFile: "migrate-second.log"
  });

  const migrationCheck = await compose(
    [
      "exec",
      "--no-TTY",
      "postgres",
      "psql",
      "-U",
      "petakeu",
      "-d",
      "petakeu",
      "-Atc",
      "SELECT count(*) FROM _migrations; SELECT to_regclass('public.report_templates'); SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='report_jobs' AND column_name='template_id');"
    ],
    { capture: true, logFile: "migration-check.log" }
  );
  const migrationLines = migrationCheck.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  // Same selection rule as apps/server/src/db/migrate.ts getMigrationFiles().
  const expectedMigrations = (
    await readdir(path.join(rootDir, "apps/server/migrations"), { withFileTypes: true })
  ).filter((entry) => entry.isFile() && /^\d+_.+\.sql$/.test(entry.name)).length;
  if (
    migrationLines[0] !== String(expectedMigrations) ||
    migrationLines[1] !== "report_templates" ||
    migrationLines[2] !== "t"
  ) {
    throw new Error(`Migration idempotency/schema check failed: ${migrationLines.join(", ")}`);
  }

  await runCommand("pnpm", ["--filter", "@petakeu/server", "seed:regions"], {
    env: integrationEnv,
    logFile: "seed-regions.log"
  });

  const integrationReport = path.join(evidenceDir, "server-integration.json");
  const failure = await runCommand(
    "pnpm",
    [
      "--filter",
      "@petakeu/server",
      "exec",
      "vitest",
      "run",
      "--coverage",
      `--coverage.reportsDirectory=${path.join(evidenceDir, "coverage")}`,
      "--reporter=json",
      `--outputFile=${integrationReport}`
    ],
    { env: integrationEnv, logFile: "server-integration.log" }
  ).then(() => null, (error) => error);
  // Names the tests that failed; the output above is too long to find them.
  await runCommand("node", ["scripts/assert-vitest-no-skips.mjs", integrationReport], {
    logFile: "server-integration-gate.log"
  });
  if (failure) throw failure;
  console.log(`Isolated integration gate passed; evidence: ${evidenceDir}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  try {
    await stack?.stop();
  } catch (error) {
    exitCode = 1;
    console.error(
      `Unable to tear down isolated Compose project: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

process.exitCode = exitCode;
