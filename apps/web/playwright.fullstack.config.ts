import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

const evidenceDir = process.env.PETAKEU_E2E_EVIDENCE_DIR ?? "test-results/fullstack";

/** Started by `scripts/run-fullstack-e2e.mjs`, which provides the running stack. */
export default defineConfig({
  testDir: "./e2e-fullstack",
  outputDir: path.join(evidenceDir, "playwright"),
  forbidOnly: !!process.env.CI,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["json", { outputFile: path.join(evidenceDir, "results.json") }]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.PETAKEU_E2E_BASE_URL,
    actionTimeout: 10_000,
    viewport: { width: 1440, height: 900 },
    // The total counts up when the map opens; these tests compare figures, not what is on its way to one.
    contextOptions: { reducedMotion: "reduce" },
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
      // The production stack signs its own certificate for localhost.
      args: process.env.PETAKEU_E2E_BASE_URL?.startsWith("https://localhost") ? ["--ignore-certificate-errors"] : []
    },
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  }
});
