FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN corepack enable pnpm

FROM base AS builder
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/server/package.json ./apps/server/
RUN pnpm install --frozen-lockfile --filter @petakeu/server...
COPY tsconfig.base.json ./
COPY apps/server ./apps/server
RUN pnpm --filter @petakeu/server build
# pnpm's symlinked node_modules cannot be copied into another layout; `deploy`
# writes a standalone production tree.
RUN pnpm --filter @petakeu/server deploy --prod /runtime \
  && mkdir -p /browser/node_modules && cp -rL /runtime/node_modules/playwright-core /browser/node_modules/ && cp apps/server/dist/pdf-browser.js /browser/

# The browser that draws PDF reports, for `browser` in docker-compose.prod.yml. Its version must be the one of playwright-core in package.json.
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 AS chromium
RUN mkdir /out && cp -r /ms-playwright/chromium_headless_shell-* /out/

# Without the other browsers and tools of that image, which make it eight times as large.
FROM ubuntu:24.04 AS browser
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=builder /browser ./
RUN node node_modules/playwright-core/cli.js install-deps chromium-headless-shell && rm -rf /var/lib/apt/lists/*
COPY --from=chromium /out /ms-playwright
USER nobody
EXPOSE 3000
CMD ["node", "pdf-browser.js"]

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /runtime/package.json ./package.json
COPY --from=builder /runtime/node_modules ./node_modules
COPY --from=builder /app/apps/server/dist ./dist
COPY --from=builder /app/apps/server/migrations ./migrations
COPY --from=builder /app/apps/server/data ./data

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4000/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]
