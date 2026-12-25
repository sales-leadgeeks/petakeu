#!/usr/bin/env node

/**
 * Full-stack browser journey: the built web app and the built API against real
 * PostgreSQL, Redis and object storage. No request is mocked.
 *
 * Extra arguments go to Playwright, e.g. `pnpm test:fullstack --headed`.
 */

import { createEvidence, startStack } from "./lib/isolated-stack.mjs";
import { freePort, processes } from "./lib/processes.mjs";

const evidence = await createEvidence("fullstack");
const { serve, waitFor, stopAll } = processes(evidence);

let stack;
let exitCode = 0;
try {
  const [apiPort, workerPort, webPort, ssoPort, browserPort] = await Promise.all(Array.from({ length: 5 }, freePort));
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
    OIDC_DEFAULT_ROLE: "viewer",
    OIDC_LABEL: "SSO Pemprov",
    PDF_BROWSER_URL: `ws://127.0.0.1:${browserPort}/`
  };
  // As in production: one process prepares, one answers, one works.
  await evidence.run("node", ["apps/server/dist/index.js", "migrate"], { env, logFile: "migrate.log" });

  const people = { tri: { email: "tri@contoh.go.id", email_verified: true, name: "Tri Handayani" } };
  const sso = serve(
    "sso",
    ["dist/test-utils/oidc-provider-cli.js", String(ssoPort), `${webOrigin}/login/sso`, JSON.stringify(people)],
    process.env,
    "apps/server"
  );
  const browser = serve("pdf-browser", ["dist/pdf-browser.js"], { ...process.env, PORT: String(browserPort) }, "apps/server");
  const api = serve("api", ["dist/index.js", "api"], env);
  const worker = serve("worker", ["dist/index.js", "worker"], { ...env, PORT: String(workerPort) });
  const web = serve(
    "web",
    ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
    { ...process.env, PETAKEU_API_ORIGIN: `http://127.0.0.1:${apiPort}` },
    "apps/web"
  );
  await Promise.all([
    waitFor(`http://127.0.0.1:${apiPort}/ready`, api),
    waitFor(`http://127.0.0.1:${workerPort}/ready`, worker),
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
  await stopAll();
  await stack?.stop().catch((error) => {
    exitCode = 1;
    console.error(`Unable to tear down the stack: ${error.message}`);
  });
}

process.exitCode = exitCode;
