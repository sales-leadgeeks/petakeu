import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync } from "node:zlib";

import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";

/** Writes `sw.js` with the names of all files of this build. */
function serviceWorker(): Plugin {
  return {
    name: "petakeu-service-worker",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const built = Object.keys(bundle).filter((file) => !file.endsWith(".map")).map((file) => `/${file}`);
        const fixed = ["/theme.js", "/manifest.webmanifest", "/icon.svg", "/icon-192.png"];
        const files = [...new Set(["/index.html", ...built, ...fixed])].sort();
        // Files in /assets carry a hash; the others need theirs counted in.
        const contents = files.map((file) => {
          const item = bundle[file.slice(1)];
          return item ? (item.type === "chunk" ? item.code : item.source) : readFileSync(new URL(`./public${file}`, import.meta.url));
        });
        const hash = createHash("sha256");
        for (const content of contents) hash.update(content);
        const template = readFileSync(new URL("./src/sw.js", import.meta.url), "utf8");
        // Looked for before they are filled in: the names of files can contain "__" as well.
        for (const placeholder of ["__CACHE__", '["__FILES__"]']) if (!template.includes(placeholder)) this.error(`sw.js has no ${placeholder}`);
        const source = template
          .replace("__CACHE__", `petakeu-app-${hash.digest("hex").slice(0, 12)}`)
          .replace('["__FILES__"]', () => JSON.stringify(files));
        this.emitFile({ type: "asset", fileName: "sw.js", source });
      }
    }
  };
}

/** A smaller copy beside each text file, for the web server to send. Making it takes too long while a visitor waits. */
function compressed(): Plugin {
  let outDir = "";
  return {
    name: "petakeu-compressed",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      for (const name of readdirSync(outDir, { recursive: true, encoding: "utf8" })) {
        if (!/\.(?:js|css|html|svg|webmanifest)$/.test(name)) continue;
        const content = readFileSync(path.join(outDir, name));
        if (content.length > 1024) writeFileSync(path.join(outDir, `${name}.br`), brotliCompressSync(content));
      }
    }
  };
}

/** The headers that Caddy sends in production, so that tests of the built app notice what they block. */
function productionHeaders(env: Record<string, string | undefined>): Record<string, string> {
  const caddyfile = readFileSync(new URL("./Caddyfile", import.meta.url), "utf8")
    .replace(/\{\$(\w+):([^}]*)\}/g, (_whole, name: string, fallback: string) => env[name] ?? fallback);
  const block = /^\(web\) \{\n\theader \{\n([\s\S]*?)\n\t\}/m.exec(caddyfile)![1];
  return Object.fromEntries([...block.matchAll(/^\t\t([\w-]+) "(.*)"$/gm)].map(([, name, value]) => [name, value]));
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  const useMsw = env.VITE_USE_MSW === "true";
  // The host stays as the browser sent it: that is how the server knows its own pages, also at 127.0.0.1.
  const proxy = { "/api": { target: env.PETAKEU_API_ORIGIN ?? "http://localhost:4000", changeOrigin: false } };

  return {
    server: { port: 5173, proxy: useMsw ? undefined : proxy },
    preview: { proxy, headers: productionHeaders(env) },
    // Small files would otherwise become data: addresses, which the content policy refuses for fonts.
    build: { assetsInlineLimit: 0 },
    plugins: [react(), serviceWorker(), compressed()],
    // Named by whoever builds a release; otherwise each build is one of its own.
    define: { __RELEASE__: JSON.stringify(process.env.PETAKEU_RELEASE || Date.now().toString(36)) },
    test: {
      globals: true,
      environment: "jsdom",
      setupFiles: "./src/test/setup.ts",
      exclude: ["node_modules", "e2e", "e2e-fullstack", "e2e-visual"],
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/**/__tests__/**", "src/mocks/**", "src/test/**", "src/types/**", "src/main.tsx", "src/*.d.ts"],
        reporter: ["text-summary"],
        // Of the unit tests; the browser tests come on top. Just below what is reached: they may go up, never down.
        thresholds: { lines: 80, branches: 73, "src/lib/**": { lines: 95, branches: 87 }, "src/hooks/**": { lines: 86, branches: 72 }, "src/pages/**": { lines: 83, branches: 73 } }
      }
    }
  };
});
