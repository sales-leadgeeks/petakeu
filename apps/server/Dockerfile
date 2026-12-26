FROM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS base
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
FROM mcr.microsoft.com/playwright:v1.66.1-resolute@sha256:07fc423d482c7c7f6d901f2f0ed3b1c8d091210f10d413a4ea03d8d3a24ec8d7 AS chromium
RUN mkdir /out && cp -r /ms-playwright/chromium_headless_shell-* /out/

# Without the other browsers and tools of that image, which make it eight times as large.
FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd AS browser
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=builder /browser ./
# Pebble comes with the image of Ubuntu and starts nothing here. What is not there needs no fixes.
# Node needs libatomic, which Ubuntu does not bring along.
RUN rm -f /usr/bin/pebble && apt-get update && apt-get --yes upgrade && apt-get install --yes --no-install-recommends libatomic1 && node node_modules/playwright-core/cli.js install-deps chromium-headless-shell && rm -rf /var/lib/apt/lists/*
COPY --from=chromium /out /ms-playwright
USER nobody
EXPOSE 3000
CMD ["node", "pdf-browser.js"]

FROM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runner
WORKDIR /app
ENV NODE_ENV=production

# Package managers are for building; what is not there needs no fixes.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx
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
