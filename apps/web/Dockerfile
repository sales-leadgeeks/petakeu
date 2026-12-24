FROM node:24-bookworm-slim AS builder
WORKDIR /app
RUN corepack enable pnpm

ARG VITE_API_BASE_URL=/api
ARG VITE_PUBLIC_MODE=false
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_PUBLIC_MODE=$VITE_PUBLIC_MODE

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile --filter @petakeu/web...
COPY tsconfig.base.json ./
COPY apps/web ./apps/web
RUN pnpm --filter @petakeu/web build

FROM nginx:1.29-alpine AS runner
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
