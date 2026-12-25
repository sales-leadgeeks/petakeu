# Environment Variables Reference

Complete reference for all environment variables in the Petakeu monorepo.

---

## Server (`apps/server`)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PORT` | No | `4000` | HTTP port for the Express server |
| `NODE_ENV` | No | `development` | Runtime environment (`development`, `production`, `test`) |
| `DATABASE_URL` | **Yes** (prod) | `postgresql://petakeu:petakeu@localhost:5432/petakeu` | PostgreSQL connection string with PostGIS. Format: `postgresql://user:pass@host:port/db` |
| `PGSSLMODE` | No | — | PostgreSQL SSL mode. Set to `require` for managed DBs (RDS, Cloud SQL) |
| `REDIS_URL` | **Yes** (prod) | `redis://localhost:6379` | Redis connection string. Format: `redis://host:port` |
| `STORAGE_BUCKET` | **Yes** (prod) | `uploads` | MinIO/S3 bucket name for file uploads |
| `STORAGE_REPORTS_BUCKET` | No | `reports` | MinIO/S3 bucket name for generated reports (PDF/Excel) |
| `STORAGE_ENDPOINT` | **Yes** (prod) | `http://localhost:9000` | MinIO/S3 endpoint URL |
| `STORAGE_PUBLIC_ENDPOINT` | No | `STORAGE_ENDPOINT` | Browser-reachable storage URL used to sign download links, when it differs from the internal `STORAGE_ENDPOINT` |
| `STORAGE_ACCESS_KEY` | **Yes** (prod) | `admin` in development | MinIO/S3 access key |
| `STORAGE_SECRET_KEY` | **Yes** (prod) | `password123` in development | MinIO/S3 secret key. Production refuses well-known passwords, for the database too |
| `STORAGE_REGION` | No | `us-east-1` | S3 region (required for AWS S3) |
| `AUTH_SECRET` | **Yes** | — | Signs access tokens, at least 32 characters. The server does not start without it, unless `AUTH_DISABLED=true`. To replace it, move the old value to `AUTH_SECRET_PREVIOUS` and restart. Generate: `openssl rand -base64 48` |
| `AUTH_SECRET_PREVIOUS` | No | — | The former `AUTH_SECRET`, accepted while you replace it. At start the server moves authenticator secrets to the new one; remove this variable after a day. Without this step, people with an authenticator app need a recovery code or a reset. If the old secret leaked, remove it right after the first start |
| `AUTH_DISABLED` | No | `false` | `true` makes every request an administrator, for development without sign-in. Refused when `NODE_ENV=production` |
| `REQUIRE_ADMIN_TWO_FACTOR` | No | `false` | `true` makes an authenticator app compulsory for administrators. Those without one connect it at their next sign-in |
| `OIDC_*` | No | — | Sign-in through an identity provider, see [Single sign-on](single-sign-on.md) |
| `AUTH_ISSUER` | No | `petakeu` | JWT issuer claim |
| `AUTH_AUDIENCE` | No | `petakeu-api` | JWT audience claim |
| `PUBLIC_REQUIRES_PUBLISHED` | No | `true` | Visitors see only data whose upload was published. Set to `false` to show them all confirmed data |
| `MAP_TILE_KEY` | No | — | Mapbox/Carto API key for custom map tiles |
| `LOG_LEVEL` | No | `debug` | Log level (`debug`, `info`, `warn`, `error`) |
| `CORS_ORIGIN` | No | — | More addresses whose pages may use the API, separated by commas. The address in `APP_PUBLIC_URL` is always allowed. Serving the API and the web app from one address needs neither |
| `TRUST_PROXY` | With a proxy in front | — | How many proxies stand in front of the API, or their addresses, separated by commas. Only then does `X-Forwarded-For` count. The supplied Compose file sets `1`, for Caddy; name proxies in front of Caddy in `TRUSTED_PROXIES`. See [Security](security.md#requests) |
| `RATE_LIMIT_FACTOR` | No | `1` | Multiplies all [request limits](security.md#requests). `0` switches them off, but not in production |
| `AUDIT_RETENTION_DAYS` | No | keep everything | Entries of the audit trail older than this are removed every night; at least `365` |
| `METRICS_TOKEN` | For `/metrics` in production | — | Bearer token that Prometheus sends. Without it production does not serve `/metrics` |
| `REPORT_SCHEDULE_ENABLED` | No | Enabled only with complete config | Set to `false` to disable automated report schedules. Missing schedule, SMTP, recipient, or region configuration also disables them safely. |
| `REPORT_SCHEDULE_WEEKLY_CRON` | No | — | Optional 5-field cron expression for weekly executive PDF reports |
| `REPORT_SCHEDULE_MONTHLY_CRON` | No | — | Optional 5-field cron expression for monthly executive PDF reports |
| `REPORT_SCHEDULE_TIMEZONE` | No | `Asia/Jakarta` | IANA timezone used to evaluate scheduled report cadence |
| `REPORT_SCHEDULE_REGION_IDS` | No | — | Comma/space-separated region UUIDs included in scheduled reports |
| `SMTP_HOST` | No | — | SMTP host; required with schedule settings to send email, and (with `SMTP_USER`, `SMTP_PASS`, `EMAIL_TO`) for IRF alert digests |
| `SMTP_PORT` | No | `587` | SMTP port (`465` implies secure transport by default) |
| `SMTP_SECURE` | No | Inferred from port | Set `true` for TLS SMTP transport |
| `SMTP_USER` / `SMTP_PASS` | No | — | Paired SMTP credentials. Optional for scheduled reports; required (with `SMTP_HOST` and `EMAIL_TO`) for IRF alert digests. When any of the four is missing, alert email is a no-op: events are still recorded in `fiscal_alert_events` and stay pending until email is configured. |
| `REPORT_EMAIL_FROM` | No | — | Sender address for scheduled report emails |
| `REPORT_EMAIL_TO` | No | — | Comma/space-separated recipient addresses |
| `REPORT_EMAIL_SUBJECT` | No | `Petakeu Executive Revenue Summary` | Subject prefix for automated report emails |
| `APPROVAL_NOTIFY_TO` | No | — | Comma/space-separated reviewer/approver addresses for approval "submitted" e-mails. Unset: submission e-mails are skipped and logged once. No fallback to `REPORT_EMAIL_TO`. Submitter e-mails (review notes, approved, published) require the JWT `email` claim; the address is stored in the submit event `metadata.submitterEmail` (personal data). |
| `APPROVAL_EMAIL_FROM` | No | `REPORT_EMAIL_FROM`, then `EMAIL_FROM` | Sender address for approval notification e-mails (also needs `SMTP_HOST`) |
| `APP_PUBLIC_URL` | **Yes** (prod) | `http://localhost:5173` | Address of the web app, used in e-mailed links. With `https://` the session cookie is `Secure` |
| `ALERTS_ENABLED` | No | `true` | Set to `false` to disable IRF alert evaluation entirely (kill switch; no queries run). Evaluation runs via the `alert-evaluation` BullMQ queue after each MV refresh cron and after an upload is confirmed. |
| `ALERTS_MIN_COVERAGE` | No | `0.8` | Minimum share (0-1) of regencies that must have reported for a period before alerts are evaluated. Below it the run is skipped and logged at warn. Lower it if provinces are uploaded one at a time. |
| `EMAIL_TO` | No | — | Recipient(s) of the IRF alert digest (comma-separated). There is no default recipient: without `EMAIL_TO` (or without `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`) alerts are recorded as pending and sent in one digest once email is configured. |
| `EMAIL_FROM` | No | — | Sender of account e-mails (invitations, password resets) and of the IRF alert digest (there: `noreply@petakeu.jatim.go.id` when unset). Falls back to `REPORT_EMAIL_FROM`, then `APPROVAL_EMAIL_FROM`. Without it or `SMTP_HOST`, administrators hand links over themselves |
| `EMAIL_TEMPLATE` | No | `https://defisitwatch.jatim.go.id/detail/{regionId}` | Per-region link in the alert digest; `{regionId}` is replaced with the region UUID |
| `WHATSAPP_ENABLED` / `WHATSAPP_API_KEY` / `WHATSAPP_PHONE_NUMBER` | No | — | WhatsApp alert channel (placeholder that only logs, once per run, when `WHATSAPP_ENABLED=true` and an API key is set) |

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

## Production Checklist

Before deploying to production, ensure all **required** variables are set:

### Server (Required for Production)
- [ ] `DATABASE_URL` - Production PostgreSQL with PostGIS
- [ ] `REDIS_URL` - Production Redis
- [ ] `STORAGE_BUCKET` - Production MinIO/S3 bucket
- [ ] `STORAGE_ENDPOINT` - Production storage endpoint
- [ ] `STORAGE_ACCESS_KEY` - Production access key
- [ ] `STORAGE_SECRET_KEY` - Production secret key
- [ ] `AUTH_SECRET` - Strong JWT secret (generate with `openssl rand -base64 32`)
- [ ] `NODE_ENV=production`
- [ ] `LOG_LEVEL=info` or `warn`
- [ ] `APP_PUBLIC_URL` - Address of the web app, with `https://`
- [ ] `TRUSTED_PROXIES` - Only with a load balancer or CDN in front of the supplied Compose file
- [ ] `CORS_ORIGIN` - Only when more than one address serves the web app

### Web (Required for Production)
- [ ] `SITE_ADDRESS` - Host name, for HTTPS
- [ ] `VITE_MAP_TILE_URL` and `CSP_IMG_SOURCES` - If using other map tiles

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
