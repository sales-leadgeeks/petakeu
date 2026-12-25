#!/usr/bin/env node

/**
 * Full-stack browser journey: the built web app and the built API against real
 * PostgreSQL, Redis and object storage. No request is mocked.
 *
 * Extra arguments go to Playwright, e.g. `pnpm test:fullstack --headed`.
 */

import { openSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";

import { createEvidence, rootDir, startStack } from "./lib/isolated-stack.mjs";

const evidence = await createEvidence("fullstack");
const children = [];

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Starts a long-running process whose output goes to the evidence directory. */
function serve(name, args, env, cwd) {
  const log = openSync(path.join(evidence.dir, `${name}.log`), "w", 0o600);
  const child = spawn(process.execPath, args, { cwd: path.join(rootDir, cwd), env, stdio: ["ignore", log, log] });
  children.push(child);
  return child;
}

async function waitFor(url, child, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (hasExited(child)) throw new Error(`${url}: process exited with ${child.exitCode ?? child.signalCode}; see ${evidence.dir}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${url} did not become ready; see ${evidence.dir}`);
}

const hasExited = (child) => child.exitCode !== null || child.signalCode !== null;

async function stopChild(child) {
  if (hasExited(child)) return;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
  await closed;
  clearTimeout(timer);
}

let stack;
let exitCode = 0;
try {
  const [apiPort, webPort, ssoPort, browserPort] = await Promise.all([freePort(), freePort(), freePort(), freePort()]);
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const ssoOrigin = `http://localhost:${ssoPort}`;
  const build = process.env.PETAKEU_SKIP_BUILD === "1"
    ? Promise.resolve()
    : evidence.run("pnpm", ["build"], {
        env: { ...process.env, VITE_API_BASE_URL: "/api", VITE_USE_MSW: "false" },
        logFile: "build.log"
      });
  const started = startStack(evidence).then((value) => {
    stack = value;
  });
  // Wait for both even if one fails: a stack that is still starting must be stopped too.
  for (const result of await Promise.allSettled([started, build])) {
    if (result.status === "rejected") throw result.reason;
  }

  const env = {
    ...stack.env,
    PORT: String(apiPort),
    APP_PUBLIC_URL: webOrigin,
    OIDC_ISSUER_URL: ssoOrigin,
    OIDC_CLIENT_ID: "petakeu",
    OIDC_CLIENT_SECRET: "rahasia-klien-untuk-uji",
    OIDC_ALLOWED_DOMAINS: "contoh.go.id",
    OIDC_LABEL: "SSO Pemprov",
    PDF_BROWSER_URL: `ws://127.0.0.1:${browserPort}/`
  };
  await evidence.run("pnpm", ["--filter", "@petakeu/server", "migrate"], { env, logFile: "migrate.log" });
  await evidence.run("pnpm", ["--filter", "@petakeu/server", "seed:regions"], { env, logFile: "seed.log" });

  const people = { tri: { email: "tri@contoh.go.id", email_verified: true, name: "Tri Handayani" } };
  const sso = serve(
    "sso",
    ["dist/test-utils/oidc-provider-cli.js", String(ssoPort), `${webOrigin}/login/sso`, JSON.stringify(people)],
    process.env,
    "apps/server"
  );
  const browser = serve("pdf-browser", ["dist/pdf-browser.js"], { ...process.env, PORT: String(browserPort) }, "apps/server");
  const api = serve("api", ["dist/index.js"], env, "apps/server");
  const web = serve(
    "web",
    ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
    { ...process.env, PETAKEU_API_ORIGIN: `http://127.0.0.1:${apiPort}` },
    "apps/web"
  );
  await Promise.all([
    waitFor(`http://127.0.0.1:${apiPort}/ready`, api),
    waitFor(`${webOrigin}/`, web),
    waitFor(`${ssoOrigin}/.well-known/openid-configuration`, sso),
    // Any answer to a plain request shows that it listens.
    waitFor(`http://127.0.0.1:${browserPort}/json`, browser)
  ]);

  await evidence.run(
    "pnpm",
    [
      "--filter", "@petakeu/web", "exec", "playwright", "test",
      "--config", "playwright.fullstack.config.ts",
      ...process.argv.slice(2)
    ],
    {
      env: {
        ...env,
        PETAKEU_E2E_BASE_URL: webOrigin,
        PETAKEU_E2E_EVIDENCE_DIR: evidence.dir
      }
    }
  );
  console.log(`Full-stack journey passed; evidence: ${evidence.dir}`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.message : String(error));
  console.error(`Evidence: ${evidence.dir}`);
} finally {
  await Promise.all(children.map(stopChild));
  await stack?.stop().catch((error) => {
    exitCode = 1;
    console.error(`Unable to tear down the stack: ${error.message}`);
  });
}

process.exitCode = exitCode;
