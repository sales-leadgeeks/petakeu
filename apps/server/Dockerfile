FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app
# pnpm in the version that package.json names.
COPY package.json ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"

FROM base AS builder
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/server/package.json ./apps/server/
RUN pnpm install --frozen-lockfile --filter @petakeu/server...
COPY tsconfig.base.json ./
COPY apps/server ./apps/server
RUN pnpm --filter @petakeu/server build && rm -rf apps/server/dist/test-utils
# pnpm's symlinked node_modules cannot be copied into another layout; `deploy`
# writes a standalone production tree.
RUN pnpm --filter @petakeu/server deploy --prod /runtime \
  && mkdir -p /browser/node_modules && cp -rL /runtime/node_modules/playwright-core /browser/node_modules/ && cp apps/server/dist/pdf-browser.js /browser/

# The browser that draws PDF reports, for `browser` in docker-compose.prod.yml. Its version must be the one of playwright-core in package.json.
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 AS chromium
RUN mkdir /out && cp -r /ms-playwright/chromium_headless_shell-* /out/

# Without the other browsers and tools of that image, which make it eight times as large.
FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09 AS browser
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=builder /browser ./
RUN apt-get update && apt-get --yes upgrade && node node_modules/playwright-core/cli.js install-deps chromium-headless-shell && rm -rf /var/lib/apt/lists/*
COPY --from=chromium /out /ms-playwright
USER nobody
EXPOSE 3000
CMD ["node", "pdf-browser.js"]

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runner
WORKDIR /app
ENV NODE_ENV=production

# Package managers are for building; what is not there needs no fixes.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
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
