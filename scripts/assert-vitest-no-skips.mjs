#!/usr/bin/env node

/** Names the tests that failed, and fails a release gate when Vitest reports pending/skipped tests. */

import { readFile } from "node:fs/promises";

const reportPath = process.argv[2];

if (!reportPath) {
  console.error("Usage: node scripts/assert-vitest-no-skips.mjs <json-report>");
  process.exit(2);
}

let report;
try {
  report = JSON.parse(await readFile(reportPath, "utf8"));
} catch (error) {
  console.error(
    `Unable to read Vitest JSON report ${reportPath}: ${
      error instanceof Error ? error.message : String(error)
    }`
  );
  process.exit(1);
}

const failed = (report?.testResults ?? []).flatMap((file) =>
  file.assertionResults.filter((test) => test.status === "failed").map((test) => ({ file: file.name, name: test.fullName, messages: test.failureMessages }))
);
// Files that did not get as far as a test.
const broken = (report?.testResults ?? []).filter((file) => file.status === "failed" && !file.assertionResults.some((test) => test.status === "failed"));
for (const { file, name, messages } of failed) console.error(`✗ ${file}\n  ${name}\n${messages.join("\n").split("\n").slice(0, 12).join("\n")}\n`);
for (const { name, message } of broken) console.error(`✗ ${name}\n${message}\n`);
if (failed.length + broken.length > 0) process.exit(1);

const pending = Number(report?.numPendingTests ?? report?.numSkippedTests ?? 0);
const todo = Number(report?.numTodoTests ?? 0);
const total = Number(report?.numTotalTests ?? 0);

if (!Number.isFinite(total) || total <= 0) {
  console.error(`Vitest JSON report contains no tests: ${reportPath}`);
  process.exit(1);
}

if (pending > 0 || todo > 0) {
  console.error(`Vitest release gate found ${pending} pending/skipped and ${todo} todo test(s).`);
  process.exit(1);
}

console.log(`Vitest release gate passed: ${total} tests ran with no skips.`);
