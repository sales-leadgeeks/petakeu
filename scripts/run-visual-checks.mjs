#!/usr/bin/env node

/**
 * Compares the main pages with the pictures in apps/web/e2e-visual/baseline.
 * `--update` takes them anew. The browser runs in the container of Playwright,
 * so that every machine draws the same.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { createEvidence, rootDir } from "./lib/isolated-stack.mjs";
import { freePort, processes } from "./lib/processes.mjs";

const web = path.join(rootDir, "apps/web");
const { version } = createRequire(path.join(web, "package.json"))("@playwright/test/package.json");
const image = readFileSync(path.join(web, "e2e-visual/image"), "utf8").trim();
if (!image.includes(`:v${version}-`)) throw new Error(`apps/web/e2e-visual/image is not for Playwright ${version}`);

const evidence = await createEvidence("visual");
const { serve, waitFor, stopAll } = processes(evidence);
let exitCode = 0;
try {
  const port = await freePort();
  // A mode of its own, because Vite allows one server for each, and `pnpm dev` may be running.
  const site = serve("web", ["node_modules/vite/bin/vite.js", "--mode", "visual", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { ...process.env, VITE_USE_MSW: "true" }, "apps/web");
  await waitFor(`http://127.0.0.1:${port}/`, site);
  await evidence.run("docker", [
    "run", "--rm", "--network", "host", "--ipc", "host", "--user", `${process.getuid()}:${process.getgid()}`, "--volume", `${rootDir}:${rootDir}`, "--workdir", web,
    "--env", "HOME=/tmp", "--env", `PLAYWRIGHT_BASE_URL=http://127.0.0.1:${port}`, ...(process.env.CI ? ["--env", "CI=true"] : []), image,
    "node", "node_modules/@playwright/test/cli.js", "test", "--config", "playwright.visual.config.ts", ...(process.argv.includes("--update") ? ["--update-snapshots=changed"] : [])
  ]);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.message.split("\n")[0] : String(error));
  console.error("The differences are in apps/web/playwright-report/visual. Intended? pnpm test:visual --update, and look at each picture");
} finally {
  await stopAll();
}

process.exitCode = exitCode;
