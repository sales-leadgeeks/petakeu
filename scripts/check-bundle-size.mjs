#!/usr/bin/env node

/**
 * What a first visit downloads and runs before the map appears, as the built
 * index.html asks for it. Run after `pnpm build`.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const BUDGET_KB = 250;
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "../apps/web/dist");
const html = await readFile(path.join(dist, "index.html"), "utf8");
const scripts = [...html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*rel="modulepreload"[^>]*\shref)="([^"]+)"/g)].map((match) => match[1]);
if (!scripts.some((name) => name.endsWith(".js") && name.includes("/assets/"))) throw new Error("No script found in dist/index.html. Run pnpm build first");

let total = 0;
for (const name of scripts) {
  const size = gzipSync(await readFile(path.join(dist, name)), { level: 9 }).length / 1024;
  total += size;
  console.log(`${size.toFixed(1).padStart(7)} kB  ${name}`);
}
console.log(`${total.toFixed(1).padStart(7)} kB  of ${BUDGET_KB} compressed`);
if (total > BUDGET_KB) {
  console.error("Too much for a first visit. Load the new part when its page opens (`lazy` in AppShell.tsx)");
  process.exitCode = 1;
}
