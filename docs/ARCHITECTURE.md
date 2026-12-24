# Petakeu System Architecture

System architecture and component design document for **Petakeu**, an Indonesian regional fiscal visualization and financial tracking dashboard.

---

## 1. System Overview

Petakeu is a high-performance web platform designed to analyze, visualize, and report on regional fiscal revenue cuts and net distributions across administrative levels in Indonesia.

The repository is structured as a **Turborepo** monorepo managed with **pnpm workspaces**:

```
petakeu/
├── apps/
│   ├── server/               # Express + TypeScript REST API backend
│   │   ├── migrations/       # Sequential raw SQL migration scripts
│   │   └── src/
│   │       ├── config/       # Environment & Swagger configs
│   │       ├── controllers/  # Express HTTP request handlers
│   │       ├── db/           # Postgres, Redis, and MinIO clients
│   │       ├── jobs/         # BullMQ worker handlers (upload & report)
│   │       ├── middleware/   # Auth (JWT) & file upload (Multer)
│   │       ├── routes/       # API route modules (mounted at /api)
│   │       ├── services/     # Core domain business logic
│   │       ├── types/        # Shared TypeScript interface definitions
│   │       └── utils/        # Logger, metrics, error helpers
│   └── web/                  # React 18 + Vite frontend SPA
│       └── src/
│           ├── api/          # HTTP client
│           ├── components/   # Shared UI & layout components
│           ├── hooks/        # React Query custom data hooks
│           ├── pages/        # Page route components (MapPage, AnalyticsPage, etc.)
│           └── lib/          # Utilities & formatting functions
├── docs/                     # Technical documentation & guides
├── monitoring/               # Prometheus rules and Grafana dashboard
├── docker-compose.dev.yml    # Local development container orchestration
└── docker-compose.prod.yml   # Production container orchestration
```

---

## 2. Architecture Diagram

### Request Flow Overview

The diagram below illustrates the end-to-end flow of network requests and background data processing:

```
Users → Nginx → React App (static)
                   ↓
             Express API (port 4000)
                /    |    \
         PgSQL  Redis  MinIO
                |
           BullMQ Workers
           (upload + report)
```

### Component Interaction (Mermaid)

```mermaid
flowchart TD
    Client[Browser / User] -->|HTTP / HTTPS| Nginx[Nginx Reverse Proxy]
    Nginx -->|Static Assets| ReactApp[React 18 SPA]
    Nginx -->|/api/*| Express[Express API - Port 4000]

    Express -->|Auth / Dynamic Queries| Postgres[(PostgreSQL 16 + PostGIS)]
    Express -->|Enqueue Jobs| Redis[(Redis 7)]
    Express -->|Store Upload Files| MinIO[(MinIO Object Storage)]

    Redis -->|Job Queue| Workers[BullMQ Workers]
    Workers -->|Parse & UPSERT Payments| Postgres
    Workers -->|Generate PDF/Excel Reports| MinIO
    Workers -->|Refresh View| Postgres
```

---

## 3. Frontend Architecture

The frontend is a single-page application (SPA) built with **React 18** and **Vite**, configured for rapid rendering and interactive spatial visualization.

### Key Libraries & Responsibilities

| Tech / Library | Purpose & Responsibilities |
| :--- | :--- |
| **React 18** | UI framework utilizing functional components, hooks, and concurrent features. |
| **Vite** | Build tool and fast HMR development server. |
| **React Query (v5)** | Server-state management, caching, polling background jobs, and query invalidation. |
| **React Leaflet** | Geographic map rendering, choropleth layer generation, and spatial hover/click triggers. |
| **Recharts** | Rendering regional fiscal ranking charts, trend sparklines, and breakdown bar charts. |
| **Tailwind CSS v4** | Utility-first responsive styling and theme configuration. |

### Module & Page Organization

The application codebase is organized around route-level page views and reusable components:

*   [`pages/MapPage`](file:///home/noah/project/petakeu/apps/web/src/pages/MapPage.tsx): Interactive map workspace combining Leaflet choropleth layers, quantile legend scales, and period controls.
*   [`pages/AnalyticsPage`](file:///home/noah/project/petakeu/apps/web/src/pages/AnalyticsPage.tsx): Executive KPI, trend, target, YoY, province-comparison, and reporting-matrix views.
*   [`pages/UploadPage`](file:///home/noah/project/petakeu/apps/web/src/pages/UploadPage.tsx): Regional revenue data upload interface and processing log table.

---

## 4. Backend Architecture

The backend is built with **Express 4** and **TypeScript**, following a clean **Controller → Service → Database/Storage** architecture.

```
Incoming Request
       │
  Middleware (auth.ts, upload.ts, error-handler)
       │
  Controller Layer (Extract params, validate schema)
       │
  Service Layer (Business logic, calculations, queue dispatch)
       │
  Data / Storage Access (PgPool, Redis, MinIO)
```

### Core Middleware

*   [`auth.ts`](file:///home/noah/project/petakeu/apps/server/src/middleware/auth.ts): Handles JWT Bearer token authentication (`requireAuth`) and role authorization (`requireRole`). Supports bypass via `AUTH_DISABLED=true` during local development.
*   [`request-context.ts`](file:///home/noah/project/petakeu/apps/server/src/middleware/request-context.ts): Propagates bounded `X-Request-Id` values and request-scoped user, region, period, and duration fields into logs and metrics.
*   [`upload.ts`](file:///home/noah/project/petakeu/apps/server/src/middleware/upload.ts): Configures **Multer** in-memory buffer storage for secure file validation and upload processing.
*   [`audit.ts`](file:///home/noah/project/petakeu/apps/server/src/middleware/audit.ts): Automatically records all mutative requests (`POST`, `PUT`, `PATCH`, `DELETE`) to the `audit_logs` table — capturing `user_id`, `action`, endpoint, IP address, and request metadata.

### API Route Structure

Application routes are mounted under `/api`:

| Route Endpoint | Module | Description |
| :--- | :--- | :--- |
| `/api/regions` | [`regions.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/regions.ts) | Administrative region metadata and parent-child hierarchy queries. |
| `/api/geo` | [`geo.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/geo.ts) | Spatial GeoJSON boundaries and choropleth metrics payloads (Redis-cached). |
| `/api/uploads` | [`uploads.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/uploads.ts) | Spreadsheet upload ingestion, hash verification, and job status. |
| `/api/reports` | [`reports.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/reports.ts) | Report job queuing and presigned download URL retrieval. |
| `/api/rankfin` | [`rankfin.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/rankfin.ts) | Fiscal ranking calculations and sortable summaries (Redis-cached). |
| `/api/defisitwatch` | [`defisitwatch.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/defisitwatch.ts) | Regional surplus and deficit monitoring statistics (Redis-cached): `GET /watchlist`, `GET /daerah/:id/penjelasan` (`viewer+`), and `GET /alerts?since=&limit=` (`viewer+`) listing recent IRF alert events from `fiscal_alert_events`, newest first. |
| `/api/audit-logs` | [`audit.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/audit.ts) | Immutable audit log endpoints (admin role required): `GET /?userId=&event=&action=&resource=&from=&to=&limit=&offset=` (paged JSON) and `GET /export` (same filters; streamed XLSX `petakeu-audit-log.xlsx`, sheet "Log audit", newest first, keyset-paged in batches of 1,000 by `(timestamp, id)`, capped at the 50,000 newest rows, string cells clamped to 32,767 characters with a `…[dipotong]` marker). Bad filters return JSON 400 before any XLSX header. Each export writes one `audit_logs` row (`event = 'audit_logs.export'`, `action = 'export'`, `details = { filters, rowCount, truncated, outcome }` with `outcome` ∈ `completed\|aborted\|failed`); a client abort stops the query loop and never finalises the workbook. |
| `/api/analytics` | [`analytics.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/analytics.ts) | Executive analytics overview and revenue-target APIs (`viewer+` reads, `operator+` writes): `GET /overview`, `/rankings`, `/reporting-matrix`, `/reporting-matrix/:regionId/:period` (detail includes `note`), `PUT` / `DELETE /reporting-matrix/:regionId/:period/note` (`operator+`, region-scope checked, audited), `GET` / `POST /targets`. `GET /overview` `kpis` also carries `reportingExpected` and `reportingSubmitted` counts (nullable on cached pre-deploy payloads). |
| `/api/approvals` | [`approvals.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/approvals.ts) | Upload approval transitions and fiscal-period lock/unlock actions. List endpoints: `GET /?status=&period=&page=&pageSize=` (`operator`/`admin`; filtered by the caller's region scope) and `GET /periods/locks` (`viewer+`); `GET /uploads/:workflowId` (`viewer+`). Transitions: `POST /uploads/:id/submit|review|approve|publish`; locks: `POST /periods/:period/lock|unlock` (`admin`). |
| `/api/region-aliases` | [`region-aliases.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/region-aliases.ts) | Canonical import aliases: list (`viewer+`), create (`operator+`, region-scope checked), update/delete (`admin`). |
| `/api/rank`, `/api/surplus-defisit` | [`fiscal.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/fiscal.ts) | Fiscal ranking and surplus/deficit endpoints mounted at the API root. |
| `/api/meta` | [`meta.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/meta.ts) | `GET /freshness` (any authenticated role, including `public`): `{ dataAsOf, mvRefreshedAt, lastUploadId }`; contains no rupiah values. `GET /health` (`viewer+`): system status envelope `{ data: SystemHealth }` (200 or 503) with component details stripped. |
| `/api/report-templates` | [`report-templates.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/report-templates.ts) | Shared report-template library: `GET /` and `GET /:id` (`operator+`); `POST /`, `PUT /:id`, `DELETE /:id` (`admin`, audited). Names are unique case-insensitively (409 on conflict); rows record `created_by`/`updated_by`. |
| `/api/saved-views` | [`saved-views.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/saved-views.ts) | Per-user saved views (`viewer+`): `GET /?page=map\|analytics` (own views), `POST /` (409 on duplicate name), `DELETE /:id` (404 when not the owner). |
| `/api/me` | [`me.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/me.ts) | `GET /` (any authenticated role): `sub`, `role`, and the caller's effective region scope. |
| `/api/admin/region-scopes` | [`region-scopes.ts`](file:///home/noah/project/petakeu/apps/server/src/routes/v1/region-scopes.ts) | Region-scope administration (`admin`): `GET /` (known users and scope status), `GET /:userSub`, `PUT /:userSub` (replace the set; audited). |

---

## 5. Database Layer

Petakeu uses **PostgreSQL 16** with the **PostGIS 3.4** extension for spatial data operations.

### Key Tables

```mermaid
erDiagram
    regions ||--o{ regions : "parent_id"
    regions ||--o{ payments : "has"
    uploads ||--o{ payments : "ingests"
    report_jobs ||--o{ regions : "filters"
    regions ||--o{ revenue_targets : "has targets"
    uploads ||--|| approval_workflows : "has workflow"
    approval_workflows ||--o{ approval_workflow_events : "records"

    regions {
        uuid id PK
        text code_bps UK
        text name
        smallint level
        uuid parent_id FK
        geometry geom "MultiPolygon 4326"
    }

    payments {
        uuid id PK
        uuid region_id FK
        date period
        numeric amount
        text source
        jsonb meta
    }

    uploads {
        uuid id PK
        text filename
        text mimetype
        integer size_bytes
        text hash UK
        text status
        text storage_path
        jsonb errors
        jsonb summary
    }

    report_jobs {
        uuid id PK
        text period
        text_array region_ids
        text format
        text status
        text download_url
        timestamptz expires_at
    }

    revenue_targets {
        uuid id PK
        uuid region_id FK
        date period
        numeric target
        text created_by
        text updated_by
    }

    approval_workflows {
        uuid id PK
        uuid upload_id FK
        date period
        text status
        text review_notes
    }

    approval_workflow_events {
        uuid id PK
        uuid workflow_id FK
        text event_type
        text actor_id
        text actor_role
        timestamptz created_at
    }

    fiscal_period_locks {
        date period PK
        timestamptz locked_at
        text locked_by
        text reason
    }
```

### Materialized View (`mv_payments_with_cut`)

`mv_payments_with_cut` sums the view `payment_facts` per region, month and revenue type: gross, share and net, once for all
confirmed data and once for what is published. `services/revenue-read-model.ts` is the only reader, so the map, analytics,
rankings, reports and exports cannot disagree ([ADR-012](adr/012-fiscal-rules-and-one-revenue-model.md)). It is refreshed after an
upload is confirmed or published, and every 15 minutes (`src/jobs/mv-refresh-cron.ts`).

### Migration Management

Database migrations are stored as sequential SQL files in [`apps/server/migrations/`](file:///home/noah/project/petakeu/apps/server/migrations/) and executed automatically on startup via [`db/migrate.ts`](file:///home/noah/project/petakeu/apps/server/src/db/migrate.ts):

| File | Description |
| :--- | :--- |
| `001_init.sql` | Core schema: `regions`, `payments`, `mv_payments_with_cut`, PostGIS setup |
| `002_uploads_reports.sql` | Upload tracking (`uploads`) and report job (`report_jobs`) tables |
| `003_gamification.sql` | Gamification league tables and scoring schema |
| `004_audit_logs.sql` | Immutable audit trail (`audit_logs`) table with indexes |
| `005_analytics_targets.sql` | Monthly `revenue_targets` used by the analytics read model |
| `006_approval_workflow.sql` | Approval workflow/event history, fiscal-period locks, and write-protection triggers |
| `007_staged_ingestion.sql` | Staged upload rows/findings, canonical region aliases, upload lifecycle fields, and persisted gross/share/net/target values |
| `008_report_filters.sql` | Persisted report range, province, ranking, amount-basis, and report-type filters |
| `010_report_jobs_requested_by.sql` | `report_jobs.requested_by` + index for per-user report scoping |
| `011_fiscal_alert_events.sql` | `fiscal_alert_events`: idempotent IRF alert events with delivered channels |
| `012_reporting_matrix_notes.sql` | `reporting_matrix_notes`: one note per region/month |
| `013_saved_views.sql` | `saved_views`: per-user named filter sets for `/map` and `/analytics` |
| `014_user_region_scopes.sql` | `user_region_scopes`: region-scoped operator accounts |

---

## 6. Background Jobs & Worker Queue

Asynchronous background processes are powered by **BullMQ** running on **Redis 7**.

### Queue Summary

```
                      ┌──────────────────────┐
                      │    Redis Queue       │
                      └──────────┬───────────┘
                                 │
                 ┌───────────────┴───────────────┐
                 ▼                               ▼
       ┌──────────────────┐            ┌──────────────────┐
       │ upload-processing│            │ report-generation│
       └─────────┬────────┘            └─────────┬────────┘
                 │                               │
                 ▼                               ▼
      • Parse XLSX / CSV              • Query aggregated data
      • Header validation             • Render PDF (pdfkit)
      • DB UPSERT payments            • Render Excel (exceljs)
      • Refresh Materialized View     • Upload to MinIO bucket
```

1.  **Upload Processing Worker** ([`upload-worker.ts`](file:///home/noah/project/petakeu/apps/server/src/jobs/upload-worker.ts)):
    *   Ingests uploaded Excel/CSV file buffers.
    *   Validates mandatory header columns (`kode_bps`, `nama_wilayah`, `periode`, `nominal`, `sumber`).
    *   **Future Period Flag**: Tags payments with `meta: { forecast: false }` when the period exceeds `CURRENT_DATE`, without rejecting valid historic records.
    *   Performs bulk `UPSERT` into the `payments` table using a unique index on `(region_id, period, source)`.
    *   Triggers `refresh_mv_payments_with_cut()` to update choropleth metrics.
    *   **Cache Invalidation**: Clears Redis cache keys for choropleth, region summaries, fiscal, defisitwatch, and rankfin after successful processing.

2.  **Report Generation Worker** ([`report-worker.ts`](file:///home/noah/project/petakeu/apps/server/src/jobs/report-worker.ts)):
    *   Queries `mv_payments_with_cut` and `regions` for specified periods and region filters.
    *   Fetches **Top 10 regional rankings** with year-over-year (YoY) net amount comparison.
    *   Generates **PDF** documents (using `pdfkit`) with a full payment table and a ranked Top-10 section showing `+/-YoY%`.
    *   Generates **Excel** files (using `exceljs`) with two worksheets: per-region payment summary and colour-coded Top-10 Rankings.
    *   Uploads output files to MinIO and generates a 24-hour presigned URL.
    *   Stores `top10Rankings` in the `report_jobs.summary` JSON field.

### Failure Handling & Retries

*   Queues are configured with **3 automatic retry attempts**.
*   Failed jobs use **exponential backoff** to handle transient database locks or network delays gracefully.

### Approval notifications

Approval transitions send best-effort courtesy e-mails through
`services/approval-notification-service.ts` (no queue or worker). The approval
service calls `notifyApprovalTransition(event)` after the transaction commits;
it is fire-and-forget, never throws and never leaves an unhandled rejection.
Configuration reuses the SMTP settings (`SMTP_*`, shared `createSmtpTransport`
in `report-email-service.ts` with 10 s connection/greeting and 20 s socket
timeouts); the sender is `APPROVAL_EMAIL_FROM` (falling back to
`REPORT_EMAIL_FROM`, then `EMAIL_FROM`).

| Transition | Recipients |
|------------|------------|
| submitted | `APPROVAL_NOTIFY_TO` (unset: skipped with one info log; never `REPORT_EMAIL_TO`) |
| reviewed with notes ("Catatan review") | submitter, unless the reviewer is the submitter |
| approved / published | submitter |
| rejected | reserved, not sent |

The submitter address is read from `approval_workflow_events.metadata.submitterEmail`
(personal data, see `docs/data-model.md`). With SMTP unconfigured or
`NODE_ENV=test` the notifier returns before any database query. Log lines carry
only the workflow id, notification type, recipient count and SMTP error codes —
never addresses, subjects, notes or raw errors. A link to
`${APP_PUBLIC_URL}/admin/approvals` is included only when `APP_PUBLIC_URL` is set.

---

## 7. Object Storage

Petakeu integrates **MinIO** as an S3-compatible object storage layer.

### Bucket Structure

*   `uploads`: Stores raw submitted spreadsheet files (`.xlsx`, `.csv`).
*   `reports`: Stores generated output files (`.pdf`, `.xlsx`).

### Security & Deduplication

*   **Presigned URLs**: Direct access to raw objects is prohibited. Files are served exclusively via presigned download URLs with a 24-hour expiration window.
*   **SHA-256 Deduplication**: Uploaded files are hashed (`SHA-256`). Re-uploading an identical file returns existing metadata, preventing duplicate processing.

---

## 8. Caching Strategy

Petakeu uses **Redis 7** as both the BullMQ job broker and the application-level read cache. All caches are implemented through the `getCached<T>()` helper in [`db/redis.ts`](file:///home/noah/project/petakeu/apps/server/src/db/redis.ts), which automatically records `petakeu_cache_hits_total` and `petakeu_cache_misses_total` Prometheus counters.

| Cache Key Pattern | Service | Default TTL | Invalidated By |
| :--- | :--- | :--- | :--- |
| `choropleth:{period}:{level}:{parent}` | `geo-service` | 1 hour | Upload completion, MV cron refresh |
| `region:list` | `region-service` | 5 min | Upload completion, MV cron refresh |
| `summary:{regionId}:{from}:{to}` | `region-service` | 5 min | Upload completion, MV cron refresh |
| `fiscal:{...params}` | `fiscal-service` | 5 min | Upload completion, MV cron refresh |
| `defisitwatch:{...params}` | `defisitwatch-service` | 5 min | Upload completion, MV cron refresh |
| `rankfin:{...params}` | `rankfin-service` | 5 min | Upload completion, MV cron refresh |

---

## 9. Observability

Application telemetry is exposed without coupling the API to a vendor-specific backend:

*   `GET /metrics` exposes Prometheus metrics for HTTP latency, database and Redis operations, cache hit/miss rates, worker jobs, upload parsing, reports, and GeoJSON payload sizes.
*   `GET /healthz` and `GET /ready` cover service health and readiness; `GET /live` provides a liveness probe.
*   Pino JSON logs receive the request context from `request-context.ts`, and BullMQ workers use the same structured logger.
*   OpenTelemetry instruments HTTP, PostgreSQL, Redis, and worker execution when tracing is enabled.
*   Deployable alert rules and a dashboard are maintained in `monitoring/prometheus-rules.yml` and `monitoring/grafana-dashboard.json`.

---

## 10. Authentication & Authorization

Authentication is based on **JWT (JSON Web Tokens)** transmitted via the `Authorization: Bearer <token>` header.

### Middleware Control Flow

```
Request → requireAuth → Is AUTH_DISABLED=true? ──Yes──> Assign Dev User (Role: Admin) → Next()
                              │
                              No
                              ▼
                    Validate JWT Signature
                              │
                    Valid? ───┼──Yes──> req.user = payload ──> requireRole(role)? ──> Next()
                              │
                             No
                              ▼
                     Return HTTP 401 / 403
```

*   **Dev Mode**: Setting `AUTH_DISABLED=true` injects a synthetic admin user (`sub: 'dev-user'`, `role: 'admin'`) for local sandbox testing.
*   **Role Enforcement**: The hierarchy is `public` → `viewer` → `operator` → `admin`. Analytics reads require `viewer+`, target registration and approval submission/review require `operator+`, and approval/publish/period-lock actions require `admin`.
*   **Report ownership**: `GET /api/reports` and `GET /api/reports/:id` return only the caller's own jobs (`report_jobs.requested_by = sub`) for non-admins; admins see all, and legacy (`NULL`) and scheduled (`system:scheduler`) jobs are admin-only.

### Region Scoping

Operator accounts can be restricted to regions through the `user_region_scopes` table (migration 014, keyed by JWT `sub`), which is the single source of truth and is managed by admins at `/admin/region-scopes` (`GET`/`PUT /api/admin/region-scopes[/:userSub]`, audited as `region_scope`). Admins and users with no rows are unrestricted. When rows exist, the effective scope is the rows expanded to all descendant regions via `regions.parent_id`, intersected with the expanded optional JWT `regionIds` claim (region UUIDs), so a claim can only narrow and never grant; the result is cached in-process for 30 s per user and invalidated on `PUT`. Enforcement is server-side and fail-closed for scoped users (`scope-service.ts`): upload list/get/rows hide out-of-scope uploads (404), confirm checks every staged row's region (403 `REGION_SCOPE` with the region names; zero staged rows is also denied), row edits require the new region to be in scope, cancel is limited to the creator or an admin, approval submit/review and the approval list filter by scope, target registration, reporting-matrix note writes and region-alias writes check the target region, and the upload worker's direct-persist path fails the upload with a `REGION_OUT_OF_SCOPE` finding. `GET /api/me` returns `{ data: { sub, role, scope: { unrestricted, regionIds, regions: [{ regionId, name, level }] } } }`, which the upload page uses to tell operators which regions they may upload for (or that they are not yet restricted).

Known limitations (by decision):

*   Operators with no scope rows remain unrestricted; the admin page flags them as "Belum dibatasi" and `/api/me` reports `unrestricted: true` to the operator.
*   `POST /api/uploads` cannot be scoped before rows are parsed; the confirm path and the worker's direct-persist path enforce scope afterwards.
*   The worker's direct-persist scope check resolves the uploader from `uploads.created_by`; an upload whose `created_by` is `NULL` is treated as unrestricted.
*   Scheduled reports have no actor and are unscoped; report export and analytics reads are not region-scoped (scoping covers writes to region data).
*   `AUTH_DISABLED=true` bypasses scoping entirely (the injected dev user is an admin).
*   The admin "known users" list is a heuristic over `user_region_scopes`, `uploads.created_by`, and upload-related `audit_logs` rows; a user who has never acted appears only after their `sub` is entered manually.

---

## 11. Deployment

Deployment is containerized using **Docker Compose**, with environment-specific configurations:

*   [`docker-compose.dev.yml`](file:///home/noah/project/petakeu/docker-compose.dev.yml): Mounts local source code for live hot-reloading across web and server.
*   [`docker-compose.prod.yml`](file:///home/noah/project/petakeu/docker-compose.prod.yml): Multi-stage production builds with resource limits, Nginx static file serving, and production Redis settings.

### Service Overview

| Service Name | Base Image / Build Target | Exposed Ports | Internal Communication |
| :--- | :--- | :--- | :--- |
| `web` | `nginx:alpine` (Prod) / `vite` (Dev) | `80:80` / `5173:5173` | Communicates with `api` backend |
| `api` | `node:20-alpine` | `4000:4000` | Connects to Postgres, Redis, and MinIO |
| `postgres` | `postgis/postgis:16-3.4` | `5432:5432` | Relational database & spatial store |
| `redis` | `redis:7-alpine` | `6379:6379` | BullMQ message broker |
| `minio` | `quay.io/minio/minio` | `9000:9000`, `9001:9001` | S3 object storage server & console |

---

## 12. Key Data Flows

### Flow 1: Excel Data Upload & Ingestion

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin User
    participant Client as React Web App
    participant API as Express API
    participant Storage as MinIO Storage
    participant Queue as Redis (BullMQ)
    participant Worker as Upload Worker
    participant DB as Postgres DB

    Admin->>Client: Select & upload Excel file
    Client->>API: POST /api/uploads (multipart/form-data)
    API->>API: Calculate SHA-256 hash & check duplicate
    API->>Storage: Store raw file in 'uploads' bucket
    API->>DB: INSERT INTO uploads (status='queued')
    API->>Queue: Enqueue 'upload-processing' job
    API-->>Client: Return upload ID & status 'queued'

    Queue->>Worker: Consume upload job
    Worker->>DB: UPDATE uploads SET status='processing'
    Worker->>Worker: Parse sheet & validate headers
    Worker->>DB: UPSERT INTO payments (period, amount, source)
    Worker->>DB: CALL refresh_mv_payments_with_cut()
    Worker->>DB: UPDATE uploads SET status='persisted'

    loop Poll Status
        Client->>API: GET /api/uploads/:id
        API->>DB: Query status & summary
        API-->>Client: Return status 'persisted'
    end
```

### Flow 2: Async Report Generation & Download

```mermaid
sequenceDiagram
    autonumber
    actor User as User / Admin
    participant Client as React Web App
    participant API as Express API
    participant Queue as Redis (BullMQ)
    participant Worker as Report Worker
    participant DB as Postgres DB
    participant Storage as MinIO Storage

    User->>Client: Request PDF / Excel Report
    Client->>API: POST /api/reports/export (period, region_ids, format)
    API->>DB: INSERT INTO report_jobs (status='queued')
    API->>Queue: Enqueue 'report-generation' job
    API-->>Client: Return job ID & status 'queued'

    Queue->>Worker: Consume report job
    Worker->>DB: UPDATE report_jobs SET status='processing'
    Worker->>DB: Query mv_payments_with_cut & regions
    Worker->>Worker: Render PDF (pdfkit) or Excel (exceljs)
    Worker->>Storage: Save file to 'reports' bucket
    Worker->>Storage: Request 24h presigned URL
    Worker->>DB: UPDATE report_jobs SET download_url, status='completed'

    loop Poll Job Status
        Client->>API: GET /api/reports/:id
        API->>DB: Query report_jobs status
        API-->>Client: Return status 'completed' & download_url
    end

    User->>Client: Click download link
    Client->>Storage: GET presigned URL (Direct download)
```
