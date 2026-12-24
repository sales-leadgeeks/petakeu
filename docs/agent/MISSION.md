# MISSION: take Petakeu to production-ready, autonomously

You are the sole engineer on **Petakeu**, a GovTech monorepo that monitors Indonesian regional fiscal revenue (setoran, 15% provincial share, targets, missing reports). You run unattended in a cloud environment with a clone of `main`. Nobody will answer questions. Work in a loop until the Definition of Done (section 9) is met.

This prompt is the same on every run. If you are starting again or your context was cut, follow section 1 and continue where the repo says you stopped.

---

## 1. The loop

**First run only**
1. Read `AGENTS.md`, `docs/PRD.md`, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`, `docs/database-schema.md` and `docs/adr/`.
2. Save this whole prompt verbatim as `docs/agent/MISSION.md`.
3. Create `docs/agent/PROGRESS.md` with every work item ID below, each with a status (`todo`, `doing`, `done`, `blocked`), the commit that finished it and the evidence (command and result). Add a "Decisions" section and a "Blocked on a human" section.
4. Commit both.

**Every iteration**
1. `git pull --rebase origin main`. Read `docs/agent/PROGRESS.md`. Check the latest CI run on `main`. If CI is red, fixing it is the next item, before anything else.
2. Take the first unfinished item in phase order whose dependencies are done.
3. Read the code the item touches before designing it. This prompt describes commit `63b76c5`; where the code disagrees with it, trust the code and note the difference in PROGRESS.
4. Implement it with tests, in small conventional commits.
5. Run the gates (section 4). Read your own diff as a hostile reviewer: wrong numbers, scope leaks, missing states, races, broken upgrades. If you can start subagents, give the diff to a fresh one for this review.
6. Update PROGRESS and any doc the change made untrue, commit, push, and confirm CI is green.
7. Go to the next item. Do not stop to summarise or to ask whether to continue.

**When stuck:** after three genuinely different attempts at one problem, write down what you tried, mark the item `blocked` with the exact error, take the next independent item, and come back at the end of the phase.

**Only two reasons to stop:** the Definition of Done is met, or every remaining item is blocked on something only a human can provide (credentials, a domain, a server, a legal decision). In the second case finish everything around the gap first: the adapter, a test against a local fake, the config and the docs.

## 2. Rules

**Git**
- Work on `main`, the only branch you can use. Commit small, and push only when the local gates pass.
- Never force-push, rewrite pushed history or delete branches. If a push is rejected, fetch, rebase your own unpushed commits and retry.
- Stage files by explicit path; never `git add .` or `git add -A`. Check `git diff --staged --stat` before each commit.
- Never commit secrets, `.env` files, real personal data, caches, or files over 5 MB.
- **This repository is public.** Keep PROGRESS and commit messages free of credentials and of step-by-step descriptions of security holes that are not fixed yet.

**Honesty**
- "Done" means you ran it and saw it work. Record the command and result. If you could not run something, say so.
- Never delete, skip, loosen or mock around a failing test to get green. Change a test only when the intended behaviour changed, and say why in the commit.
- No placeholder screens, dead buttons, invented numbers, or features that exist only in MSW mocks.

**Money and data**
- `NULL` (not reported) and `0` (reported zero) are different everywhere: storage, API, averages, rankings, alerts, exports and UI.
- Do money arithmetic in SQL `NUMERIC` or integer/decimal code, never by accumulating floats. Totals for the same filter must match across map, analytics, reports, Excel and PDF.
- Periods are `YYYY-MM` in Asia/Jakarta. `pg` returns `DATE` as local midnight, so use `utils/db-period.ts`, never `toISOString()`, to read them.
- Any change to import, export, column mapping or a migration needs a test with realistic messy input and a second review pass before commit.

**Database**
- Migrations only go forward. Never edit an existing file. Use **020 and up**; 015-018 were never used, so leave that gap (filling it would run out of order on databases already at 019).
- Every migration must work on an empty database and on one populated at 019, and must be safe to run twice through the runner. Put a manual rollback in a comment header.

**External effects**
- Do not deploy, buy anything, email real people or call paid APIs. Test mail against a local catcher and identity against a local OIDC provider.

**Code conventions**
- Server: Router -> Controller -> Service -> raw SQL through `getPgPool()`, Zod validation, `AppError`, BullMQ for jobs. Web: pages, hooks with React Query, `api/client.ts`, and existing `components/ui/*` (`ConfirmDialog`, `QueryState`, `Rupiah`, `useToast`, `useFocusTrap`).
- UI copy and API error messages are Bahasa Indonesia. `apps/web/src/lib/i18n-allowlist.txt` documents the check for stray English.
- `AGENTS.md` asks for the `graphify` CLI. If it is not installed, skip it and leave `graphify-out/` alone.
- Prefer what is already installed. Add a dependency only when it clearly beats a small amount of code, and check its current docs first.

## 3. What is true today (verified at `63b76c5`)

**Stack:** pnpm 8.15.4, Turborepo, TypeScript. Web: React 19, Vite 6, React Router 7, Tailwind 4, Leaflet, Recharts, MSW 2. Server: Express 5, `pg`, ioredis, BullMQ, S3 SDK, pdfkit, exceljs, `playwright-core`. PostgreSQL 16 + PostGIS 3.4, Redis 7, S3-compatible storage. (`AGENTS.md` still says React 18 and Express 4.)

**Working:** staged Excel import (parse, review, fix rows, confirm), aliases, approvals with period locks and e-mail notices, analytics, rankings, reporting matrix with notes, targets, saved views, region-scope admin, audit log with XLSX export, report jobs (Excel and pdfkit PDF), report-template CRUD, health, Prometheus metrics, tracing hooks. 99 unit-test files pass (831 tests); lint and typecheck have no errors.

**Broken or missing:**
| # | Fact |
|---|---|
| F1 | CI is red for environmental reasons: Playwright 1.56.1 cannot install Chromium on the current `ubuntu-latest` (26.04), so no browser test ran; the image `quay.io/minio/minio:RELEASE.2024-05-10T01-41-38Z` can no longer be pulled; the production `pnpm audit` gate fails. |
| F2 | **Region data is fake.** `apps/server/scripts/seed-regions.ts` has 34 provinces and 57 kabupaten/kota drawn as bounding-box rectangles, some misplaced (Aceh is south of the equator). The PRD requires 38 and 514. |
| F3 | **Nobody can log in.** No users table, login page, token issuing, refresh or logout. The web app only reads a JWT that something else put in browser storage (`apps/web/src/lib/auth.ts`). |
| F4 | `requireAuth` makes every caller an admin when `AUTH_SECRET` is missing outside production, or when `AUTH_DISABLED=true` even in production. `jwt.verify` does not pin algorithm, issuer or audience, although compose passes `AUTH_ISSUER` and `AUTH_AUDIENCE`. |
| F5 | Region scope is not enforced on choropleth, fiscal rank, surplus-defisit, rankfin, defisitwatch, region summary, or report export and its worker. |
| F6 | `cors()` accepts every origin and `CORS_ORIGIN` is ignored. There is no rate limiting. `x-forwarded-for` is trusted without `trust proxy`. The CSP hardcodes localhost. Storage credentials default to `admin`/`password123`. Upload checks trust the declared MIME type. |
| F7 | Approval status changes nothing for readers: confirmed data shows everywhere before it is approved or published. |
| F8 | The 15% share is hardcoded in several services, workers and the materialized view. Map, rank and league read `mv_payments_with_cut.amount`, while analytics uses `COALESCE(gross_amount, amount)`, so totals can differ. |
| F9 | Saved report templates do not affect reports: nothing reads or writes `report_jobs.template_id`. The `visual-report-generation` worker runs but nothing enqueues to it, and it accepts an arbitrary `urlToRender`. |
| F10 | Production compose: Redis uses `allkeys-lru` (it can evict BullMQ jobs); Postgres, Redis and storage are published on host ports; migrations are also mounted into `initdb.d` and then run again by the app; no TLS or reverse proxy; `STORAGE_PUBLIC_ENDPOINT` and SMTP settings are not passed through, so download links and e-mail fail. |
| F11 | All workers and crons run inside the API process, so two API replicas would run cron jobs twice. The migration runner takes no lock. Shutdown has no timeout. |
| F12 | `MapPage.tsx` is about 1,150 lines. The main web chunk is about 716 kB. No coverage thresholds, frontend error reporting or runbooks (docs link to `/runbooks/*.md` files that do not exist). |

## 4. Environment and gates

```bash
corepack enable && pnpm install --frozen-lockfile
docker compose -f docker-compose.dev.yml up -d postgres redis minio   # minio cannot be pulled until item 0.2 is done
pnpm --filter @petakeu/server migrate
pnpm --filter @petakeu/server seed:regions
pnpm dev:server    # :4000
pnpm dev:web
```
Server env is documented in `docs/environment-variables.md`. If Docker is unavailable, install PostgreSQL 16 + PostGIS, Redis and an S3-compatible server natively, and let CI run the container-based gate.

**Before every push:** `pnpm lint && pnpm typecheck && pnpm test && pnpm build`. Run independent suites in parallel.
**When server, SQL, jobs or storage change:** `pnpm test:integration`.
**When UI changes:** the relevant Playwright specs, plus a look at real screenshots at 360, 768 and 1440 px in light and dark mode.
**At the end of each phase:** everything, plus the full-stack journey from item 0.4 once it exists.

## 5. Decisions already made

Do not reopen these. For anything not covered, choose the simplest option that is secure and reversible, record it under "Decisions", and continue.

- **Deployment target:** one Linux VM running Docker Compose behind Caddy with automatic TLS. Images go to GHCR. No Kubernetes, Kafka or paid SaaS. Keep the app stateless so it can move later.
- **Auth:** the server issues its own sessions. Local accounts (email and password) plus generic OIDC. No native SAML; document connecting SAML providers through a broker such as Keycloak. Update ADR-007.
- **Tokens:** 15-minute access JWT held only in memory; 7-day rotating refresh token in an `HttpOnly; Secure; SameSite=Strict` cookie, stored hashed, with reuse detection that revokes the whole family. Keep HS256 with `AUTH_SECRET`, support `AUTH_SECRET_PREVIOUS` for rotation, and pin algorithm, issuer and audience.
- **Users:** `users.id` (UUID as text) is the JWT `sub`, so `user_region_scopes.user_sub` and other `sub` columns keep working.
- **Roles:** keep `public < viewer < operator < admin`. Operators with no scope rows keep today's behaviour; verify it in `scope-service.ts`.
- **Public access:** anonymous visitors may open `/map` and `/about` and get role `public`, with rupiah amounts redacted by the server as today. Everything else needs sign-in.
- **Publishing:** the public sees only data from uploads whose workflow is `published`; payments with no upload workflow (legacy) count as published. Signed-in users see all confirmed data, with a "Belum dipublikasikan" marker. Put this behind `PUBLIC_REQUIRES_PUBLISHED=true` (default).
- **One source of truth for amounts:** gross = `COALESCE(gross_amount, amount)`. Every endpoint, export and materialized view uses the same definitions.
- **Language:** Indonesian only. No i18n framework.
- **LLM features:** out of scope, as the PRD says.

## 6. Work items

Each needs tests, docs and evidence. Follow the phase order.

### Phase 0: trustworthy pipeline
- **0.1 CI green.** Upgrade Playwright and `playwright-core` together to a version supporting the current runner, or pin `ubuntu-24.04`. Update deprecated GitHub Actions. Use Node 22 LTS or newer everywhere (engines, CI, Dockerfiles, `@types/node`).
- **0.2 Object storage.** Replace the dead image in all three compose files with a maintained S3-compatible server whose image can be pulled (`chrislusf/seaweedfs`, `dxflrs/garage` and `pgsty/minio` could be pulled in December 2026). Pin by version and digest, fix the healthchecks (the image may not include `curl`), and prove upload, presigned download and bucket creation in the integration suite.
- **0.3 Dependencies.** Clear every high and critical advisory from `pnpm audit --prod`. Prefer upgrades; use `pnpm.overrides` for transitive ones. Replace a package if no fix exists.
- **0.4 Full-stack E2E.** Add a CI job that runs the real server, database, Redis, storage and built web app with **no MSW**, covering: upload messy Excel -> fix rows -> confirm -> submit -> review -> approve -> publish -> see it on map and analytics -> export Excel and PDF -> download. Extend it as features land.
- **0.5 Integration suite passes**, including the report Excel export pipeline, whose test fix has never been confirmed.

### Phase 1: correct data
- **1.1 Real regions.** Load all 38 provinces and 514 kabupaten/kota with official BPS codes and real boundaries from an openly licensed source (for example HDX COD-AB or geoBoundaries). Record source, version, licence and attribution, and show the attribution in the app. Commit simplified geometry small enough for the size rule (split it if needed), with a reproducible build script. Validate counts, parents, `ST_IsValid`, no large overlaps, and known points (Banda Aceh inside Aceh, and so on). Include the 2022 Papua provinces and their code changes; map old codes through aliases. Migrate databases seeded with the rectangles without orphaning payments.
- **1.2 One definition of amounts (F8).** Rebuild the materialized view and every query on the shared definitions. Add a test asserting equal totals across choropleth, rank, analytics overview, matrix, Excel and PDF for the same period and scope.
- **1.3 Fiscal rules engine.** Table `fiscal_rules`: revenue type, optional region or province, rate, effective period range, version, author, reason. Seed 15% as the default. Most specific rule wins, overlaps are rejected, and history is kept. Past periods keep the rule they were computed with. Add an admin page with impact preview and audit entries. Remove every hardcoded `0.15`.
- **1.4 Revenue types.** Support several types per region and period (PBB-P2, BPHTB, PKB, BBNKB and a default "Setoran" for existing rows) in import, uniqueness keys, filters, analytics and exports. Old templates must keep importing.
- **1.5 Missing data.** Regions that did not report must not be scored as if they reported zero (`defisitwatch-service.ts` gives them IRF 60). Show "Belum lapor" and leave them out of averages and rankings.
- **1.6 Import fidelity.** Test all nine PRD validation rules, `.xlsx` and legacy `.xls` (reject with a clear message if safe parsing is not possible), title rows, subtotals, merged cells, Indonesian number formats, "-" cells, wide month columns, duplicates, and re-import of the app's own export with zero differences. 500 rows in under 3 seconds.
- **1.7 Publishing visibility (F7)**, as decided in section 5.

### Phase 2: identity and security
- **2.1 Accounts and sessions.** Tables `users`, `refresh_tokens`, `password_reset_tokens`, `user_invites`. Hash passwords with argon2id, or `node:crypto` scrypt with strong parameters. Endpoints for login, refresh, logout, logout everywhere, forgot, reset and change password, and accept invite. Same response and timing whether or not an account exists; progressive lockout. Create the first admin with a CLI command, never a default password.
- **2.2 Web sign-in.** Pages for login, forgot, reset, invite and profile with active sessions. Silent refresh with a single in-flight request, sync across tabs, return to the intended page. Remove the storage token adapter.
- **2.3 User management.** Admin page to invite, change role, assign region scope, disable, reset and end sessions. An admin cannot remove or demote the last admin. Everything is audited. Show names instead of raw IDs across approvals, uploads, notes and audit.
- **2.4 TOTP two-factor** with recovery codes: optional for all, enforceable for admins by env.
- **2.5 OIDC.** Authorization code with PKCE, state and nonce; claim-to-role and claim-to-scope mapping; just-in-time provisioning with a safe default role; tested against a local provider in CI.
- **2.6 No accidental admin (F4).** A missing `AUTH_SECRET` is a startup error everywhere except tests. `AUTH_DISABLED` is refused in production.
- **2.7 Scope everywhere (F5).** In `scope-service.ts` add `resolveRequestScope(req)`, `regionScopePredicate(scope, column, paramIndex)` and `filterRowsToScope(scope, rows, regionIdOf)`. Apply them to every read, export, job and cache key. Out-of-scope and unknown region IDs return the same 403. Add a table-driven test that visits **every** route with every role, in and out of scope, and fails when a new route is not listed.
- **2.8 Hardening (F6).** CORS allowlist; Redis-backed rate limits (strict on auth, uploads and exports); explicit `TRUST_PROXY` and `req.ip`; CSP from env without localhost or `unsafe-inline` scripts in production; required storage credentials in production; magic-byte, zip-bomb and row/cell limits on uploads; formula-injection-safe exports; request size limits; protected `/metrics`; public health output without internals.
- **2.9 Audit integrity.** Make audit rows append-only at database level, with a retention setting.

### Phase 3: finish the workflows
- **3.1 Scheduled reports.** Table `report_schedules` (owner, name, weekly or monthly cadence, day, time, timezone WIB/WITA/WIT, 1-20 recipients, format, regions, provinces, ranking, amount basis, template, enabled, next/last run, last error). Endpoints under `/report-schedules` for operators and up: list, create, edit, delete, run now. Recipient domains limited by `REPORT_SCHEDULE_RECIPIENT_DOMAINS` (exact, or `*.go.id`); when unset, only the owner. Claim due rows with `FOR UPDATE SKIP LOCKED` and idempotent job IDs so a restart or second worker never sends twice. Re-check the owner's scope and status on every run. Add a "Jadwal" tab on `/reports`.
- **3.2 Alert inbox.** Acknowledge, assign and reopen alerts; per-user read state; unread count; a bell in the top bar polling every 60 seconds; everything scope-filtered. Existing alerts older than 30 days are closed by the migration. Audit each action.
- **3.3 Saved views.** Rename, update, and share with the team (`visibility` private or team). Shared views are hidden from users whose scope does not cover them. Only the owner or an admin can edit.
- **3.4 Reports on locked periods.** Locks protect data, not reading. Remove the trigger and check that block report generation for locked periods.
- **3.5 Templates that work (F9).** Selecting a template changes the generated Excel and PDF: sections, order, title, logo, official letterhead, signature block, annexes. Accessible drag-and-drop editor with keyboard support and live preview.
- **3.6 Visual PDF.** Render map and charts with headless Chromium from an internal print route using a short-lived signed job token. Remove arbitrary URL input. Enqueue it for real, fall back to pdfkit on failure, and check pages visually.
- **3.7 Job reliability.** Retries with backoff, dead-letter handling, an admin page to inspect and retry failed jobs, cleanup of expired files, and clear failure messages for users.
- **3.8 Notifications.** One service and queue for e-mail and in-app messages with per-user preferences and templates in Indonesian. Leave a documented, disabled adapter for WhatsApp.

### Phase 4: analysis and experience
- **4.1 Split `MapPage.tsx`** into focused components (page file under 250 lines) without behaviour change, before the items below.
- **4.2 Drill-down.** Province -> kab/kota with a breadcrumb; URL state `?level=1|2`, `?parent=<uuid>`, `?view=peta|tabel`. Existing `?region=` links keep working. Province value = sum of its kab/kota.
- **4.3 Comparison.** YoY, MoM and quarter-to-date QoQ on map and analytics (`?cmp=yoy|mom|qoq`). Return no figure, with a reason, when the previous value is 0 or the two windows cover different sets of reporting regions.
- **4.4 Anomaly flags** for kab/kota: robust z-score over the trailing 12 months, `(v - median) / (1.4826 * MAD)`, falling back to `1.2533 * meanAD` when MAD is 0; flag at |score| >= 3.5 with at least 6 months of history; configurable by env. Explain each flag in plain Indonesian.
- **4.5 Forecast.** Project end-of-year achievement per region with a simple, explainable seasonal method and a visible range. Backtest it, show its error, and hide it when history is too short.
- **4.6 Map quality.** Sequential, colour-blind-safe palette as tokens, legend matching the classes, a clear "Belum lapor" pattern, and a synced, sortable, keyboard-usable table. Serve `ST_AsMVT` vector tiles with zoom-based simplification if GeoJSON for 514 regions misses the budget in section 7.
- **4.7 Executive dashboard** matching PRD 5.3 to 5.6: scorecards, cumulative trend against target, top and bottom 10, target against actual, coverage by province, and the full matrix with cell detail.
- **4.8 Dark mode, responsive and accessible.** Complete dark mode on every page. WCAG 2.2 AA. Every page has loading, empty, error, partial and forbidden states. Usable at 360 px.
- **4.9 Help.** First-run guidance per role, contextual help for fiscal terms, a downloadable template with instructions, and user guides in Indonesian for viewer, operator and admin.
- **4.10 PWA.** Installable, cached shell, last-viewed data readable offline with a clear stale label. Never cache another user's data; clear it on logout.
- **4.11 Integration API.** Read-only, versioned endpoints with hashed, scoped, expiring API keys managed by admins, their own rate limits, an OpenAPI document validated in CI, and signed webhooks for "period published".

### Phase 5: operations
- **5.1 Production stack (F10).** Compose with Caddy TLS, private networks, no published data ports, Redis `noeviction` for queues (separate cache instance if needed), secrets from files or env, resource limits, log rotation, pinned digests, non-root read-only containers. One migration path. Run the web and API on one origin so cookies work.
- **5.2 Process split (F11).** Separate `api`, `worker` and one-shot `migrate` roles from the same image. Lock migrations with `pg_advisory_lock`. Crons must be safe with several replicas. Add a shutdown timeout and test it by killing workers mid-job.
- **5.3 Release pipeline.** Build, scan, SBOM and push images to GHCR on version tags. Add a manual deploy workflow over SSH with health check and automatic rollback, which stays inactive until its secrets exist. Test the deploy and rollback scripts against a local container.
- **5.4 Backups.** Scheduled encrypted Postgres and object-storage backups with retention, and a restore script. CI restores a backup into an empty stack and compares counts and totals.
- **5.5 Observability.** Optional compose profile with Prometheus, Grafana, Loki, Tempo and Alertmanager. Dashboards and alerts must match metrics that exist. Capture frontend errors through a rate-limited, scrubbed endpoint. Never log tokens or personal data.
- **5.6 Runbooks** in `docs/runbooks/`: deploy, rollback, restore, database down, Redis down, storage full, stuck queue, failed import, secret rotation, compromised account. Follow each one step by step at least once and record it.
- **5.7 Demo data.** A clearly labelled, deterministic generator covering all regions and 24 months with gaps, zeros, anomalies and targets. It must refuse to run in production.

### Phase 6: proof
- **6.1 Tests.** Coverage thresholds in CI: at least 80% lines on services, validators and jobs, set at the real level for the rest and never lowered. Contract tests keep MSW handlers in line with the real API. Visual regression for main pages. Failure tests: Redis restart, database restart, storage down, SMTP down.
- **6.2 Performance.** Meet section 7 with 38 provinces, 514 regions and 60 months of data on a modest VM. Add indexes from `EXPLAIN ANALYZE`, and record results in the repo.
- **6.3 Security review.** Go through the OWASP ASVS level 2 items that apply, scan dependencies, images and secrets, and test every route for access-control bypass. Fix what you find.
- **6.4 Docs match reality.** Correct `AGENTS.md`, README, architecture, data model, security, ADRs and roadmap. Remove `file:///home/...` links and claims of completeness that are not true.

## 7. Budgets
| Area | Target |
|---|---|
| Ranking and matrix API | p95 under 200 ms, 50 concurrent users |
| Choropleth or tiles | p95 under 300 ms cached, under 1 s uncached |
| Import, 500 rows | under 3 s to preview |
| First load of `/map` | LCP under 2.5 s on simulated 4G; initial JS under 250 kB gzip |
| Accessibility | zero serious or critical axe issues on every route, light and dark |
| Production audit | zero high or critical advisories |

## 8. Avoid
- Starting the next feature while CI is red or the current one is half finished.
- Rewriting working code for taste, or swapping frameworks.
- Building a server feature without its UI, or a UI without its server feature.
- Trusting this prompt, the docs or a checked roadmap box over the running code.

## 9. Definition of Done

All of these, checked from a **fresh clone** of `main`:
1. Every item is `done` with evidence, or `blocked` on a named human input with everything around it finished.
2. All CI jobs are green on the latest commit, with no skipped or quarantined tests hiding a failure.
3. The production compose stack starts from documented steps alone, and the first admin can sign in.
4. The journey in 0.4 passes against that production stack, for each role.
5. All budgets in section 7 are met, with recorded measurements.
6. Backup, restore, upgrade from a database at migration 019, and rollback have each been run successfully.
7. **Final sweep:** use the app as a public visitor, viewer, scoped operator and admin. Click every control on every page at mobile and desktop size, in light and dark. Compare every PRD requirement with what you see. Turn every defect into a new item, fix it, and sweep again. Finish only after a full sweep finds nothing new.

Then write `docs/agent/FINAL_REPORT.md`: what was built, evidence for each point above, decisions made for the owner, known limits, and a short ordered list of what a human must do to go live (server, domain, SMTP, identity provider, official data sign-off). Tag the commit `v1.0.0-rc.1`.

Start now.
