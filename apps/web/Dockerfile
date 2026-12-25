FROM node:24-bookworm-slim AS builder
WORKDIR /app
RUN corepack enable pnpm

ARG VITE_API_BASE_URL=/api
ARG VITE_PUBLIC_MODE=false
ARG VITE_MAP_TILE_URL=
ARG VITE_MAP_TILE_ATTRIBUTION=
ARG VITE_MAP_TILE_URL_DARK=
ARG VITE_MAP_TILE_ATTRIBUTION_DARK=
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_PUBLIC_MODE=$VITE_PUBLIC_MODE \
    VITE_MAP_TILE_URL=$VITE_MAP_TILE_URL \
    VITE_MAP_TILE_ATTRIBUTION=$VITE_MAP_TILE_ATTRIBUTION \
    VITE_MAP_TILE_URL_DARK=$VITE_MAP_TILE_URL_DARK \
    VITE_MAP_TILE_ATTRIBUTION_DARK=$VITE_MAP_TILE_ATTRIBUTION_DARK

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile --filter @petakeu/web...
COPY tsconfig.base.json ./
COPY apps/web ./apps/web
# The service worker with example data is for development only.
RUN pnpm --filter @petakeu/web build && rm -f apps/web/dist/mockServiceWorker.js

FROM caddy:2.11-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS runner
COPY --from=builder /app/apps/web/dist /srv
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
EXPOSE 80 443
