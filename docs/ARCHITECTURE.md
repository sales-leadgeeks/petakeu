# Architecture

How Petakeu is built and why it works the way it does. The decisions behind it are in the [ADRs](adr/README.md), the tables in
[Database schema](database-schema.md), and the running system in the [Deployment guide](deployment-guide.md).

## The parts

```mermaid
flowchart LR
    People[Browser] -->|HTTPS| Web[web: Caddy with the app]
    Systems[Other systems] -->|API key| Web
    Web -->|/api| Api[api]
    Api --> Database[(PostgreSQL + PostGIS)]
    Api --> Cache[(cache: Redis)]
    Api -->|jobs| Queues[(redis: queues)]
    Api --> Storage[(storage: S3)]
    Queues --> Worker[worker]
    Worker --> Database
    Worker --> Storage
    Worker -->|print page| Browser[browser: Chromium]
    Browser --> Web
    Worker -->|SMTP| Mail[Mail server]
    Worker -->|signed calls| Receivers[Webhook receivers]
    Api -->|OpenID Connect| Provider[Identity provider]
```

The repository is a monorepo (Turborepo, pnpm):

| Directory | Holds |
| --- | --- |
| `apps/web` | The app: React 19, Vite, Tailwind CSS 4, Leaflet, Recharts, React Query, React Router |
| `apps/server` | The server: Express 5, raw SQL through `pg`, BullMQ, Zod, ExcelJS, pdfkit |
| `apps/server/migrations` | Numbered SQL files. A released one never changes |
| `apps/server/data` | Regions and boundaries of BPS, words that are no passwords |
| `docker`, `docker-compose.*.yml`, `scripts` | Images, stacks, deployment, backup, and the tests that need containers |
| `monitoring` | Prometheus rules, Alertmanager, Grafana dashboard, Loki, Tempo |

## The server

One image runs in four roles (`src/process.ts`):

| Role | Does |
| --- | --- |
| `migrate` | Migrations, regions, buckets, the database role of the others; then it ends. Nothing starts before it has |
| `api` | Answers requests. Keeps nothing, so there can be several |
| `worker` | Reads uploads, makes reports, sends mails and webhooks, evaluates alerts, does what runs by the clock. There can be several |
| `all` | Everything in one process, for development |

A request passes `routes/v1` (who may), `controllers` (reads and checks the input), `services` (does it) and the database.
Services are the only place with SQL. What a caller may see is part of each query, see [Region scoping](#region-scoping).

Middleware, in order: a request id that goes into every log line and answer; metrics; security headers; allowed origins; request
limits; body sizes. `middleware/audit.ts` writes down every change that a signed-in person makes. Errors are `AppError` with a
message in Indonesian that says what to do; `utils/error-handler.ts` turns anything else into a sentence without details.

| Address below `/api` | About |
| --- | --- |
| `/auth`, `/me`, `/users` | Signing in, own account, accounts of others |
| `/geo`, `/regions`, `/analytics`, `/rank`, `/surplus-defisit`, `/defisitwatch`, `/rankfin` | Figures. `/geo/boundaries` has the shapes, which never change with a month |
| `/uploads`, `/approvals`, `/region-aliases` | From a file to published figures |
| `/fiscal-rules`, `/revenue-types`, `/analytics/targets` | What figures are compared and shared by |
| `/alerts`, `/notifications` | What needs attention |
| `/reports`, `/report-templates`, `/report-schedules`, `/print` | Reports |
| `/saved-views` | Named filters |
| `/audit-logs`, `/failed-work`, `/meta`, `/client-errors` | Running it |
| `/api-keys`, `/webhooks`, `/integration/v1` | Other systems, see [Integration API](integration-api.md) |

`src/integration/access-control.integration.test.ts` lists every route with the least role it needs, and fails when one is missing.
What each route accepts is in `src/validators`, what it answers in `src/types`. This API is the app's own and changes with it; the one
that other systems can rely on is the [Integration API](integration-api.md).

## Figures

1. **An upload** is stored as it came, then read by a worker in a thread with limits (`jobs/upload-reader.ts`): titles, units, months
   across or down, several tables and sheets (`services/upload-layout.ts`). Each figure becomes a staged row.
2. **Every row is checked** against regions, rules, locks and what is stored (`services/upload-validation.ts`). People correct rows,
   leave them out, and accept each warning. Whether one row is right depends on the others, so the whole file is checked again
   after each change and once more when it is saved.
3. **Saving** writes `payments` and `revenue_targets`, with the share by the [fiscal rule](adr/012-fiscal-rules-and-one-revenue-model.md) of the month.
   From then on people who are signed in see the figures, marked "Belum dipublikasikan".
4. **Approval** goes from draft to review, approved and published, the last two by administrators, and the approval by somebody else than
   the uploader. Only then visitors and other systems see them. Until a correction is published they keep seeing the figures before it.

**There is one way to read revenue**: `services/revenue-read-model.ts`, over two materialized views. Map, analytics, rankings, reports,
exports and alerts use it, so equal filters give equal totals. `NULL` means not reported and `0` a reported zero, everywhere. The views are
refreshed when figures, publication or targets change, and every 15 minutes in case that failed. See [Performance](performance.md).

Money is added up in SQL as `NUMERIC`, or in whole sen (`utils/money.ts`). Months are calendar months in Jakarta (`utils/period.ts`).

**Comparisons, unusual amounts and projections** are computed with methods that can be explained in a sentence, see
[ADR-015](adr/015-explainable-analysis.md).

## Work in the background

Three queues in Redis hold uploads, reports and alert evaluations, each tried three times. A job holds an id only; what is to be done is in the
database, so a lost queue loses no work: `jobs/recurring.ts` finds what waits in the database and not in the queue, and puts it back.
What broke for good is on "Pekerjaan Gagal", where an administrator tries it again.

`jobs/recurring.ts` is also the one list of what runs by the clock. Several workers may run it at once: rows are taken with locks, and what must
happen once has a unique key in the database.

Mails and webhook calls wait in tables (`outgoing_mails`, `webhook_deliveries`), written in the transaction of what they are about. See
[Notifications](notifications.md).

**Reports** follow one layout for every format, from a template or from the kind of report. A browser in a container of its own draws the
print page of the app into a PDF, with map and charts; pdfkit makes a plain one when that fails ([ADR-014](adr/014-reports-drawn-by-a-browser.md)).
Excel files have a sheet "Data Impor" that can be uploaded again. Files are kept for 30 days, and handed out by the API after it has checked
who asks. The storage itself is never open to anyone.

## Caching

`db/redis.ts` reads through the cache. Every key contains what the caller may see, the filter and a generation; any change to figures raises the
generation, so no answer from before is found again. When many ask the same before it is there, one request works it out. While Redis is away,
answers come from the database.

Production has two servers: `redis` for queues, which refuses new work when it is full, and `cache`, which forgets the oldest.

## The app

`src/pages` has one file for each page, `src/hooks` the queries, `src/api/client.ts` every call to the server. Filters live in the address, so
that every view can be reloaded and shared. Pages and Leaflet are loaded when they are needed.

- **Signing in**: the access token is kept in memory, the one that renews it in a cookie that scripts cannot read (`lib/auth.ts`).
- **Without a connection** the app opens and shows the last answers, with their date ([ADR-016](adr/016-reading-without-a-connection.md)).
- **Mocks** (`src/mocks`) answer in browser tests and when `VITE_USE_MSW=true`. Recorded answers of the server keep them honest:
  `api-contract.test.ts`. See [Working with mocks](MSW-DEVELOPMENT.md).

## Observing it

JSON logs with a request id, metrics at `/metrics`, traces with OpenTelemetry, and `/live`, `/ready` and `/healthz`. See
[Error handling and observability](error-handling-observability.md).

## Accounts

See [Security](security.md) for the whole picture and [ADR-013](adr/013-own-accounts-and-sessions.md) for the reasons. `requireAuth` checks the token,
then reads its session and account from the database for each request. `requireRole` compares roles: `public`, `viewer`, `operator`, `admin`.
`allowVisitors` marks routes that also answer people without an account, with published figures and without rupiah.

For development `AUTH_DISABLED=true` makes everyone the administrator `dev-user`. Production refuses it.

## Region Scoping

Accounts other than administrators can be limited to regions: rows in `user_region_scopes`, managed at `/admin/users`. Each row
covers everything below it, so a province stands for all its kabupaten/kota. Without rows an account may work on all regions.

**Reading.** Every figure is read through `services/revenue-read-model.ts`, whose filter has a `scope`. `revenueFilter(req)` and
`scopeFilter(req)` fill it from the account, and `filterKey` puts it in every cache key, so answers are never shared between
people with different regions. Totals, ranks and legends are computed over the regions someone may see, and the pages say so.
Lists that are not revenue (alerts, targets, aliases, regions, uploads, approvals) use the same scope.

**Asking for a region.** A region outside the scope and one that does not exist get the same answer, 403 `REGION_SCOPE`. A
province is accepted as a filter when at least one of its kabupaten/kota is in scope; the answer covers only those. Uploads and
reports of others answer 404.

**Writing.** Targets, notes and upload rows need a region in scope; a province only counts when all of it is. Rows of an uploaded
file about other regions are left out when it is read, with one notice, and are never compared with stored figures: the findings
of an upload say only what its uploader may know, whoever edits it. Names that apply to everyone (region aliases) need an account without limits.

**Reports.** The worker reads the scope of the person who asked when it makes the report, not when it was asked for. A finished
report records the kabupaten/kota it contains in `report_jobs.scope_region_ids`; when its maker loses one of them, the report
disappears for them.
Scheduled system reports have no such limit.

Everything is in `services/scope-service.ts`. `access-control.integration.test.ts` visits every route with every role, fails when
a route is not listed there, and searches all answers to a limited account for traces of another region.

A changed scope takes up to 30 seconds to reach other server processes.
