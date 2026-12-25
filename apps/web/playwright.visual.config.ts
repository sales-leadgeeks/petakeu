import { defineConfig } from "@playwright/test";

/** Run by `pnpm test:visual`, in the container of Playwright: another machine draws letters a little differently. */
export default defineConfig({
  testDir: "./e2e-visual",
  snapshotPathTemplate: "{testDir}/baseline/{arg}{ext}",
  outputDir: "test-results/visual",
  forbidOnly: !!process.env.CI,
  // One that is missing is a fault, not something to make up on the way.
  updateSnapshots: "none",
  workers: 2,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report/visual" }]],
  expect: { toHaveScreenshot: { animations: "disabled", caret: "hide", scale: "css", maxDiffPixels: 60 } },
  use: { baseURL: process.env.PLAYWRIGHT_BASE_URL, locale: "id-ID", timezoneId: "Asia/Jakarta", reducedMotion: "reduce" }
});
