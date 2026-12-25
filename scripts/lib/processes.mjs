/** Long-running Node processes for the test scripts, with their output in the evidence directory. */

import { openSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";

import { rootDir } from "./isolated-stack.mjs";

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const hasExited = (child) => child.exitCode !== null || child.signalCode !== null;

/** Resolves with `{ code, signal }`. */
export function exitOf(child) {
  if (hasExited(child)) return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  return new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
}

export function processes(evidence) {
  const children = [];
  return {
    serve(name, args, env, cwd = "apps/server") {
      const logFile = path.join(evidence.dir, `${name}.log`);
      const log = openSync(logFile, "a", 0o600);
      const child = spawn(process.execPath, args, { cwd: path.join(rootDir, cwd), env, stdio: ["ignore", log, log] });
      child.log = () => readFileSync(logFile, "utf8");
      children.push(child);
      return child;
    },
    async waitFor(url, child, timeoutMs = 60_000) {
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
    },
    async stopAll() {
      await Promise.all(children.filter((child) => !hasExited(child)).map(async (child) => {
        child.kill("SIGTERM");
        const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
        await exitOf(child);
        clearTimeout(timer);
      }));
    }
  };
}
