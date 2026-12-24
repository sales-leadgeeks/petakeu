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
RUN pnpm --filter @petakeu/server deploy --prod /runtime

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
