# Environment Variables Reference

Complete reference for all environment variables in the Petakeu monorepo. In production they go to `.env` next to `docker-compose.prod.yml`, and passwords to `secrets/`: see the [deployment guide](deployment-guide.md).

Each secret can also come from a file: `AUTH_SECRET_FILE=/run/secrets/auth_secret` stands for `AUTH_SECRET`. This works for `AUTH_SECRET`, `AUTH_SECRET_PREVIOUS`, `DATABASE_URL`, `DATABASE_PASSWORD`, `REDIS_URL`, `REDIS_CACHE_URL`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `SMTP_PASS`, `OIDC_CLIENT_SECRET` and `METRICS_TOKEN`. An empty file means not set.

---

## Server (`apps/server`)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PORT` | No | `4000` | HTTP port for the Express server |
| `NODE_ENV` | No | `development` | Runtime environment (`development`, `production`, `test`) |
| `DATABASE_URL` | **Yes** (prod) | `postgresql://petakeu:petakeu@localhost:5432/petakeu` | PostgreSQL connection string with PostGIS. Over a network add `?sslmode=verify-full`. Format: `postgresql://user:pass@host:port/db` |
| `DATABASE_PASSWORD` | No | — | Password for `DATABASE_URL`, when it is not part of it |
| `APP_DATABASE_PASSWORD` | No | — | For the role `migrate` only: makes the role `petakeu_app` with this password, which may read and write rows and nothing else |
| `REDIS_URL` | **Yes** (prod) | `redis://localhost:6379` | Redis connection string. Format: `redis://host:port` |
| `REDIS_CACHE_URL` | No | `REDIS_URL` | Another Redis for cached figures and request limits. It may forget; the one for the queues must have `maxmemory-policy noeviction` |
| `STORAGE_BUCKET` | **Yes** (prod) | `uploads` | MinIO/S3 bucket name for file uploads |
| `STORAGE_REPORTS_BUCKET` | No | `reports` | MinIO/S3 bucket name for generated reports (PDF/Excel) |
| `STORAGE_ENDPOINT` | **Yes** (prod) | `http://localhost:9000` | MinIO/S3 endpoint URL |
| `STORAGE_ACCESS_KEY` | **Yes** (prod) | `admin` in development | MinIO/S3 access key |
| `STORAGE_SECRET_KEY` | **Yes** (prod) | `password123` in development | MinIO/S3 secret key. Production refuses well-known passwords, for the database too |
| `STORAGE_REGION` | No | `us-east-1` | S3 region (required for AWS S3) |
| `AUTH_SECRET` | **Yes** | — | Signs access tokens, at least 32 characters. The server does not start without it, unless `AUTH_DISABLED=true`. To replace it, move the old value to `AUTH_SECRET_PREVIOUS` and restart. Generate: `openssl rand -base64 48` |
| `AUTH_SECRET_PREVIOUS` | No | — | The former `AUTH_SECRET`, accepted while you replace it. At start the server moves authenticator secrets to the new one; remove this variable after a day. Without this step, people with an authenticator app need a recovery code or a reset. If the old secret leaked, remove it right after the first start |
| `AUTH_DISABLED` | No | `false` | `true` makes every request an administrator, for development without sign-in. Refused when `NODE_ENV=production` |
| `REQUIRE_ADMIN_TWO_FACTOR` | No | `false` | `true` makes an authenticator app compulsory for administrators. Those without one connect it at their next sign-in |
| `APPROVAL_BY_SECOND_PERSON` | No | `true` | Whoever uploaded, saved or submitted a file cannot approve it, unless there is no other active administrator |
| `OIDC_*` | No | — | Sign-in through an identity provider, see [Single sign-on](single-sign-on.md) |
| `AUTH_ISSUER` | No | `petakeu` | JWT issuer claim |
| `AUTH_AUDIENCE` | No | `petakeu-api` | JWT audience claim |
| `PUBLIC_REQUIRES_PUBLISHED` | No | `true` | Visitors see only data whose upload was published. Set to `false` to show them all confirmed data |
| `MAP_TILE_KEY` | No | — | Mapbox/Carto API key for custom map tiles |
| `LOG_LEVEL` | No | `info` in production, else `debug` | Log level (`debug`, `info`, `warn`, `error`) |
| `CORS_ORIGIN` | No | — | More addresses whose pages may use the API, separated by commas. The address in `APP_PUBLIC_URL` is always allowed. Serving the API and the web app from one address needs neither |
| `TRUST_PROXY` | With a proxy in front | — | How many proxies stand in front of the API, or their addresses, separated by commas. Only then does `X-Forwarded-For` count. The supplied Compose file sets `1`, for Caddy; name proxies in front of Caddy in `TRUSTED_PROXIES`. See [Security](security.md#requests) |
| `RATE_LIMIT_FACTOR` | No | `1` | Multiplies all [request limits](security.md#requests). `0` switches them off, but not in production |
| `AUDIT_RETENTION_DAYS` | No | keep everything | Entries of the audit trail older than this are removed every night; at least `365` |
| `METRICS_TOKEN` | For `/metrics` in production | — | Bearer token that Prometheus sends. Without it production does not serve `/metrics` |
| `SMTP_HOST` | For e-mail | — | Mail server. Without it and `EMAIL_FROM` nothing is mailed: messages stay in the app, and administrators get invitation and reset links to pass on. See [Notifications](notifications.md) |
| `SMTP_PORT` | No | `587` | Port of the mail server. `465` means TLS from the first byte |
| `SMTP_SECURE` | No | From the port | `true` for TLS from the first byte |
| `SMTP_USER` / `SMTP_PASS` | No | — | Account at the mail server. With one, nothing is sent over a connection that is not encrypted |
| `EMAIL_FROM` | For e-mail | — | The one sender of everything Petakeu mails, for example `Petakeu <no-reply@jatengprov.go.id>` |
| `PDF_BROWSER_URL` | No | — | Browser that draws PDF reports with map and charts, as `ws://browser:3000/`. The supplied production Compose file has one. Unset: PDFs with tables and text only. Locally: `pnpm --filter @petakeu/server pdf-browser` listens on `ws://127.0.0.1:3000/` |
| `PRINT_ORIGIN` | No | `APP_PUBLIC_URL` | Where that browser finds the web app. Over `http://` the host may not be called `web`, `app`, `dev` or `page`: Chromium opens those with HTTPS only |
| `ANOMALY_THRESHOLD` | No | `3.5` | Distance from the median, in units of the usual spread, from which an amount is flagged as unusual; at least `1` |
| `ANOMALY_MIN_MONTHS` | No | `6` | Months of history, of the twelve before, that a region needs to be judged; `3` to `12` |
| `REPORT_SCHEDULE_RECIPIENT_DOMAINS` | No | — | Domains that scheduled reports may be sent to, such as `jatengprov.go.id, *.go.id`. Unset: only to the owner of the schedule |
| `WEBHOOK_PRIVATE_HOSTS` | No | — | Hosts inside the agency's network that webhooks may call, also over HTTP, such as `sipd.internal, 10.1.2.3`. Unset: only public addresses with HTTPS. See [Integration API](integration-api.md) |
| `APP_PUBLIC_URL` | **Yes** (prod) | `http://localhost:5173` | Address of the web app, used in e-mailed links. With `https://` the session cookie is `Secure` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | No | — | Where traces go, such as `http://tempo:4318`. Unset: nothing is traced. See [Monitoring](error-handling-observability.md#monitoring) |
| `SHUTDOWN_TIMEOUT_SECONDS` | No | `80` | How long a process that is asked to stop may finish its work. Less than what Docker waits before it kills (`stop_grace_period`) |
| `ALERTS_ENABLED` | No | `true` | `false` stops the search for new fiscal alerts and the daily summary |
| `ALERTS_MIN_COVERAGE` | No | `0.8` | Minimum share (0-1) of regencies that must have reported for a period before alerts are evaluated. Below it the run is skipped and logged at warn. Lower it if provinces are uploaded one at a time. |

---

## Production stack (`.env` next to `docker-compose.prod.yml`)

`scripts/setup-production.sh` writes the first five. The settings of the server below belong there too.

| Variable | Default | Description |
|----------|---------|-------------|
| `COMPOSE_FILE` | `docker-compose.prod.yml` | Files of the stack, with [changes of your own](deployment-guide.md#changes-of-your-own) after a `:` |
| `SITE_ADDRESS` | `:80` | Host name of the site. See the web container below |
| `APP_PUBLIC_URL` | — | Its full address, for links in e-mails |
| `SERVER_ID` | `petakeu` | Whose backups are whose, when servers share a repository. Leave it as it is |
| `IPV6` | `false` | `true` when visitors come over IPv6 |
| `PETAKEU_VERSION` | — | Written by `deploy.sh` |
| `HTTP_PORT`, `HTTPS_PORT` | `80`, `443` | Other ports, when something else stands in front |
| `SECRETS_DIR` | `./secrets` | Where the files with passwords are |
| `API_REPLICAS`, `WORKER_REPLICAS` | `1` | How many containers answer requests and do the work |

---

## Web (`apps/web`)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `VITE_API_BASE_URL` | No | `/api` | Base URL for API calls. Keep it relative: the web container passes `/api` on to the server, and sign-in needs one origin |
| `VITE_PUBLIC_MODE` | No | `false` | Enable public mode (hides detailed numbers, shows only quantile classes). Can also use `?public=1` |
| `VITE_SCENARIO` | No | `normal` | MSW mock data scenario. Options: `normal`, `spike`, `partial` (missing, zero, unpublished and per-type data), `missing-geometry`, `empty`. Can also use `?scenario=` |
| `VITE_MAP_TILE_URL` | No | OpenStreetMap | Custom map tile URL template. Name its server in `CSP_IMG_SOURCES` as well |
| `VITE_MAP_TILE_ATTRIBUTION` | No | OpenStreetMap | Map tile attribution HTML |
| `VITE_MAP_TILE_URL_DARK` | No | CartoDB Dark Matter | Map tile URL template used when dark mode is active |
| `VITE_MAP_TILE_ATTRIBUTION_DARK` | No | CartoDB/OSM | Map tile attribution HTML used when dark mode is active |
| `VITE_ENABLE_ADMIN_DASHBOARD` | No | `true` | Show admin navigation items |
| `VITE_ENABLE_REPORTS` | No | `true` | Enable reports feature |

The web container (Caddy) reads these when it starts:

| Variable | Default | Description |
|----------|---------|-------------|
| `SITE_ADDRESS` | `:80` | Host name of the site, e.g. `petakeu.contoh.go.id`. With one, Caddy serves HTTPS and obtains the certificate itself |
| `API_UPSTREAM` | `api:4000` | Where `/api` goes |
| `TRUSTED_PROXIES` | — | Addresses or networks of proxies in front of Caddy, such as a load balancer, separated by spaces. Without it everyone behind that proxy shares one request limit |
| `CSP_IMG_SOURCES` | OpenStreetMap and CARTO | Servers that images and map tiles may come from, separated by spaces |
| `CSP_CONNECT_SOURCES` | — | More servers that the app may call |

---

## Docker Compose Development (`docker-compose.dev.yml`)

The following are set automatically in the development Docker Compose:

| Service | Variable | Value |
|---------|----------|-------|
| `postgres` | `POSTGRES_DB` | `petakeu` |
| `postgres` | `POSTGRES_USER` | `petakeu` |
| `postgres` | `POSTGRES_PASSWORD` | `petakeu` |
| `redis` | — | — |
| `minio` | `MINIO_ROOT_USER` | `admin` |
| `minio` | `MINIO_ROOT_PASSWORD` | `password123` |
| `api` | `DATABASE_URL` | `postgresql://petakeu:petakeu@postgres:5432/petakeu` |
| `api` | `REDIS_URL` | `redis://redis:6379` |
| `api` | `STORAGE_BUCKET` | `uploads` |
| `api` | `STORAGE_REPORTS_BUCKET` | `reports` |
| `api` | `STORAGE_ENDPOINT` | `http://minio:9000` |
| `api` | `STORAGE_ACCESS_KEY` | `admin` |
| `api` | `STORAGE_SECRET_KEY` | `password123` |
| `api` | `AUTH_DISABLED` | No | `false` | `true` makes every request an administrator, for development without sign-in. Refused when `NODE_ENV=production` |
| `web` | `VITE_API_BASE_URL` | `http://api:4000/api` |

---

## Monitoring (profile `monitoring` in `docker-compose.prod.yml`)

| Variable | Default | Description |
|----------|---------|-------------|
| `COMPOSE_PROFILES` | — | `monitoring` starts Prometheus, Alertmanager, Grafana, Loki and Tempo |
| `ALERT_EMAIL_TO` | — | Who gets alerts. They go through the mail server in `SMTP_*` |
| `GRAFANA_PORT` | `3000` | Port of the dashboard on `127.0.0.1` of the server |
| `DOCKER_LOGS_DIR` | `/var/lib/docker/containers` | Where Docker keeps its logs, if somewhere else |

---

## Backups (`backup` in `docker-compose.prod.yml`)

| Variable | Default | Description |
|----------|---------|-------------|
| `BACKUP_DIR` | `./backups` | Where backups go on the server |
| `BACKUP_REPOSITORY` | that directory | A bucket in S3 storage instead, such as `s3:https://s3.example.com/petakeu`. The bucket must exist. Its secret key belongs in `secrets/backup_storage_key` |
| `BACKUP_ACCESS_KEY`, `BACKUP_REGION` | — | For that bucket |
| `BACKUP_TIME`, `BACKUP_TIME_ZONE` | `02:30`, `Asia/Jakarta` | When |
| `BACKUP_KEEP_DAILY`, `_WEEKLY`, `_MONTHLY` | `7`, `5`, `12` | How many are kept, besides everything of the last three days |

---

## Quick Setup

### Development (with Docker)
```bash
docker compose -f docker-compose.dev.yml up --build
```

### Development (Local)
```bash
# Server
cd apps/server
cp .env.example .env
# Edit .env with your local DB/Redis if not using Docker
pnpm dev

# Web
cd apps/web
cp .env.example .env.local
pnpm dev
```

### Production
```bash
# Server
cd apps/server
cp .env.example .env
# Fill in all production values
pnpm build && pnpm start

# Web
cd apps/web
cp .env.example .env.production
# Fill in production API URL
pnpm build && pnpm preview
```

---

## Variable Precedence

1. **System environment variables** (highest priority)
2. **`.env` / `.env.local` files**
3. **Docker Compose `environment` section**
4. **Hardcoded defaults in code** (lowest priority)

For Vite (web), only variables prefixed with `VITE_` are exposed to the client bundle.
