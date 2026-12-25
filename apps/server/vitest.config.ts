import { defineConfig } from "vitest/config";

const INTEGRATION = "src/integration/**/*.test.ts";

export default defineConfig({
  test: {
    environment: "node",
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.test.ts"], exclude: [INTEGRATION] } },
      // One file at a time: they share a database. Without PETAKEU_INTEGRATION=1 they skip themselves.
      { extends: true, test: { name: "integration", include: [INTEGRATION], maxWorkers: 1, fileParallelism: false, sequence: { groupOrder: 1 } } }
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/test-utils/**", "src/integration/**", "src/types/**"],
      reporter: ["text-summary", "json-summary", "json"],
      reportOnFailure: true,
      // Of unit and integration tests together, as `pnpm test:integration` runs them. Just below what
      // is reached: they may go up, never down. Processes, CLIs and the PDF browser are run by
      // `test:processes` and `test:production` instead.
      thresholds: {
        lines: 93,
        branches: 85,
        "src/services/**": { lines: 96, branches: 88 },
        "src/validators/**": { lines: 94, branches: 86 },
        "src/jobs/**": { lines: 92, branches: 88 },
        "src/reports/**": { lines: 97, branches: 88 },
        "src/controllers/**": { lines: 93, branches: 74 },
        "src/middleware/**": { lines: 93, branches: 86 }
      }
    }
  }
});
