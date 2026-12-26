# Caddy from docker/tools instead of its own image: with a current Go, and nothing else in the container.
FROM golang:1.27-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50 AS tools
WORKDIR /src
COPY docker/tools/go.mod docker/tools/go.sum ./
RUN go mod download
COPY docker/tools ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/ github.com/caddyserver/caddy/v2/cmd/caddy ./healthcheck

FROM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS builder
WORKDIR /app
# pnpm in the version that package.json names.
COPY package.json ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"

ARG VITE_API_BASE_URL=/api
ARG VITE_PUBLIC_MODE=false
ARG VITE_MAP_TILE_URL=
ARG VITE_MAP_TILE_ATTRIBUTION=
ARG VITE_MAP_TILE_URL_DARK=
ARG VITE_MAP_TILE_ATTRIBUTION_DARK=
ARG PETAKEU_RELEASE=
ENV PETAKEU_RELEASE=$PETAKEU_RELEASE \
    VITE_API_BASE_URL=$VITE_API_BASE_URL \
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
RUN pnpm --filter @petakeu/web build && rm -f apps/web/dist/mockServiceWorker.js*

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5 AS runner
COPY --from=tools /out/ /usr/local/bin/
COPY --from=builder /app/apps/web/dist /srv
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
# Certificates go to /data.
ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config
USER 1000:1000
EXPOSE 80 443
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=5 CMD ["healthcheck", "http://127.0.0.1:8081/print/"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
