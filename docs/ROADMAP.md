# Petakeu Product & Technical Roadmap

This document serves as the master roadmap and remaining work tracker for Petakeu. It synthesizes the status from the [Implementation Checklist](file:///home/noah/project/petakeu/docs/implementation-checklist.md) and outlines the phased strategy for ongoing and future development.

**Current Status Date:** 2026-08-14
**Target Architecture:** Monolithic Express API + React FE + PostGIS + Redis + BullMQ + MinIO

---

## 1. Project Status Summary

The overall implementation status across all technical domains as of **2026-08-12**:

| Domain | Completed / Total | Progress | Visual Indicator | Status / Remaining Gap |
| :--- | :---: | :---: | :--- | :--- |
| **A. Foundation & Infra** | 4 / 4 | 100% | `[██████████]` | ✅ Complete |
| **B. API & Data** | 16 / 16 | 100% | `[██████████]` | ✅ Complete |
| **C. Frontend** | 7 / 7 | 100% | `[██████████]` | ✅ Complete |
| **D. Security** | 5 / 5 | 100% | `[██████████]` | ✅ Complete for MVP audit requirements |
| **E. Data Quality** | 5 / 5 | 100% | `[██████████]` | ✅ Complete |
| **F. Performance** | 5 / 5 | 100% | `[██████████]` | ✅ Complete |
| **G. Observability** | 4 / 4 | 100% | `[██████████]` | ✅ Complete for application-level telemetry |
| **H. Testing** | 8 / 8 | 100% | `[██████████]` | Integration, browser, load, and security suites added; live execution is infrastructure-gated |
| **Overall MVP Total** | **54 / 54** | **100%** | `[██████████]` | **Phase 1 and release-hardening implementation complete; deployment verification remains** |

Repository-side R4/R5 implementation and release automation are complete. The
remaining unchecked items are staging acceptance gates that require live
infrastructure, backup/restore evidence, and retained CI artifacts.

```mermaid
flowchart LR
    P1["Phase 1: MVP Core (100% Complete)\n- GeoJSON Choropleth\n- Excel Parser & Storage\n- Base PDF/Excel Exports\n- Auth & Access Control"]
    P2["Phase 2: Analytics & Insights (100% Complete)\n- Executive Dashboard\n- Trend, Target & YoY Analysis\n- Multi-Province Compare\n- Reporting Grid"]
    P3["Phase 3: Enterprise Features (6/6 Complete)\n- RBAC, approvals & period locks\n- Searchable audit UI\n- Scheduled/email reports\n- Branded PDF exports"]
    P4["Phase 4: Advanced GovTech & Analytics\n- Visual reports (Puppeteer)\n- Enterprise SSO (SAML/OIDC)\n- Command Palette & Dark Mode\n- Dynamic fiscal rules engine"]
    P5["Phase 5: Platform Scale & Ops Maturity\n- Vector Tiles (MVT)\n- Worker container scaling\n- Centralized observability\n- Advanced test automation"]
    
    P1 --> P2 --> P3 --> P4 --> P5
    
    style P1 fill:#d4edda,stroke:#28a745,stroke-width:2px
    style P2 fill:#d4edda,stroke:#28a745,stroke-width:2px
    style P3 fill:#d4edda,stroke:#28a745,stroke-width:2px
    style P4 fill:#fff3cd,stroke:#ffc107,stroke-width:2px
    style P5 fill:#e2e3e5,stroke:#6c757d,stroke-width:1px
```

---

## 2. Phase 1 — MVP (Current Phase)

Phase 1 establishes the operational core: ingesting regional financial data (setoran PPh/PPN), cleaning and storing records in PostGIS, rendering interactive national/regional choropleth maps with a 15% cut calculation (*Potongan 15%*), and providing basic report generation.

### ✅ Completed Items
- **Region Master & Geospatial Data:** Ingestion and seeding of BPS regional hierarchy (provinsi, kabupaten/kota, kecamatan, desa/kelurahan) with GIST spatial indexing.
- **Excel Importer & Data Cleaning:** Multipart file upload pipeline with SHA-256 deduplication, schema validation, period normalization (`YYYY-MM-01`), and transactional upsert into `payments`.
- **Monthly Records & Missing Data Detection:** Tracking of monthly records with automated materialized view refresh triggers.
- **Fiscal & Financial Rankings:** FiscalView ranking endpoints (`/api/rank`, `/api/surplus-defisit`), RankFin tier league tables (`/api/rankfin/league`), and DefisitWatch watchlist (`/api/defisitwatch/watchlist`).
- **Excel & PDF Exports:** Asynchronous job processing via BullMQ worker producing presigned MinIO download URLs.
- **Full Frontend Application:** React + Leaflet map client with 5-class quantile legend, period selection, public/private view toggles, upload drag-and-drop dashboard, and job status monitoring.
- **Infrastructure & Storage Services:** Docker Compose orchestration for API, Web, Postgres/PostGIS, Redis, MinIO, and BullMQ worker.
- **Authentication:** Bearer JWT middleware with environment bypass switch (`AUTH_DISABLED`).

### 📋 Remaining Work (MVP Completion Criteria)
- [x] **Health Check Endpoint (`GET /healthz`):** Implement full readiness check probing API, Redis connection, BullMQ worker status, PostGIS DB query, and MinIO storage bucket accessibility.
- [x] **Redis Cache for Choropleth GeoJSON:** Implement Redis caching layer with key structure `choropleth:{period}:{level}:{parent}`, configurable TTL (e.g., 1 hour), and explicit cache invalidation on successful file uploads.
- [x] **Full Report Content:** Extend PDF/Excel report generator to include top 10 region rankings, sparkline mini-choropleth summaries, and complete per-region payment comparison tables.
- [x] **Audit Logging System:** Implement immutable audit logging table (`audit_logs`) and middleware recording action timestamp, `user_id`, endpoint, IP address, file upload hashes, and report requests.
- [x] **Future Period Warning Flag:** Add validation rule checking incoming upload periods against `CURRENT_DATE`. Flag future periods with `forecast=false` warning without rejecting valid historic data.
- [x] **Redis Cache for Aggregations:** Cache heavy summary endpoints (`/api/regions/:id/summary`) with TTL invalidation.
- [x] **Streaming Response for Large Exports:** Refactored `report-worker.ts` to use `ExcelJS.stream.xlsx.WorkbookWriter` and PDFKit `PassThrough` stream piped directly to MinIO via `uploadReportStream` — no full `Buffer` materialised in V8 heap.
- [x] **Performance Benchmarking:** Self-contained benchmark script at `scripts/benchmark-perf.ts` (`pnpm benchmark`) measures p50/p95/p99 latency under ≥ 10 req/sec load, with separate cache-hit (< 300ms) and cold-miss (< 2s) SLA verdict and `--json` CI output.

---

## 3. Phase 2 — Analytics & Insights

Phase 2 focuses on turning raw financial payment records into actionable decision support analytics for regional executive leadership.

- [x] **Interactive Analytics Dashboard:** KPI cards displaying national total setoran, month-over-month growth, active reporting coverage, and top outlier regions.
- [x] **Monthly Revenue Trend Visualization:** Dynamic monthly trend chart with actual-versus-target series and seasonal range support.
- [x] **Top/Bottom Region Comparison:** Side-by-side comparison tool comparing top performing vs lagging kabupaten/kota within selected provinces.
- [x] **Target vs. Actual Analysis:** Target registration API/model plus variance and achievement visualization.
- [x] **Multi-Province Comparison:** Cross-province analytical view for comparative regional fiscal performance.
- [x] **Historical Data (YoY Comparison):** Year-over-year growth analytics matching current month against the same month of previous fiscal years (`period` vs `period - 12 months`).
- [x] **Region Reporting Matrix:** Visual grid (✅ Reporting / ❌ Missing / ⚠️ Delayed) displaying submission compliance across all 514 kabupaten/kota.

---

## 4. Phase 3 — Enterprise Features

Phase 3 introduces enterprise governance, multi-tenant RBAC, workflow approvals, and institutional reporting.

- [x] **Role-Based Access Control (RBAC):** Enforce strict role hierarchy (`public`, `viewer`, `operator`, `admin`):
  - `public`: Aggregated color quantiles only (no raw currency values).
  - `viewer`: Read-only access to detailed numbers and reports.
  - `operator`: Upload data, trigger re-parsing, request exports.
  - `admin`: User management, audit logs, system configuration.
- [x] **Data Approval Workflow:** Multi-stage review workflow for uploaded payment files (Draft → Under Review → Approved → Published), with append-only transition history.
- [x] **Data Locking:** Ability to freeze and lock fiscal periods post-approval to prevent inadvertent overwrites or historical modification.
- [x] **Enterprise Audit Trail UI:** Searchable, filterable, paginated log inspector in the admin shell; API RBAC remains authoritative.
- [x] **Scheduled & Automated Reports:** Configurable weekly/monthly cron jobs enqueue idempotent executive-summary PDFs and dispatch completed files through an SMTP-backed BullMQ email worker.
- [x] **Branded PDF Reports:** Optional bounded text and PNG/JPEG data-URI branding for PDF headers, footers, logos, and official signatures; unbranded output remains backward-compatible.

---

## 5. Testing Roadmap

The complete **8/8 test coverage set is now present**. Integration and live security checks are opt-in because they require PostgreSQL/PostGIS, Redis, MinIO, BullMQ, and a running API; deployment verification is still required before production release.

```
apps/server/src/
├── integration/
│   ├── upload-pipeline.integration.test.ts
│   └── report-generation.integration.test.ts
apps/web/e2e/
├── release-hardening.spec.ts
└── security-contracts.spec.ts
scripts/
├── choropleth-load.k6.js
└── run-choropleth-load.mjs
```

### 📋 Actionable Checklist
- [x] **Unit Tests — Core Calculations:** Test period normalization (`2026-08` → `2026-08-01`), BPS regional code pattern matching, and 5-class quantile classification algorithm edges.
- [x] **Unit Tests — Excel Parser:** Test parser resilience against header variations, invalid/future periods, blank/error rows, and numeric parsing paths.
- [x] **Integration Tests — Ingestion Pipeline:** Opt-in real integration test covers `POST /api/uploads` → BullMQ → `payments` → materialized-view refresh and cache invalidation (`PETAKEU_INTEGRATION=1`).
- [x] **Integration Tests — Report Generation:** Opt-in real integration test covers report queue execution, MinIO persistence, workbook output, and presigned URL expiry.
- [x] **E2E Tests — Map & Detail UI:** Playwright coverage verifies map initialization, legend/layer interaction, feature detail, and download behavior.
- [x] **E2E Tests — RBAC Enforcement:** Live opt-in contracts verify public redaction and role-specific upload/detail access.
- [x] **Load Testing — Cache Effectiveness:** k6 script and dependency-free Node fallback execute ≥10 req/sec warm/cold scenarios and emit p95 SLA JSON.
- [x] **Security Testing:** Live opt-in contracts verify public payload redaction and future presigned URL expiry metadata.

The opt-in live suites are intentionally skipped when their required services or tokens are unavailable; a skipped local run is not a production readiness verdict.

---

## 6. Observability Roadmap

Application-level observability is **100% implemented**. Deployment still needs Prometheus/Grafana wiring and an alert receiver in each environment.

- [x] **Structured JSON Logging:** Standardized log formatter attaching contextual metadata (`request_id`, `user_id`, `region_code`, `period`, `duration_ms`) across express requests and BullMQ jobs.
- [x] **Application & System Metrics:** Prometheus metric instrumentation tracking:
  - Cache hit/miss rates (`petakeu_cache_hits_total`, `petakeu_cache_misses_total`)
  - DB query latency (`petakeu_db_query_duration_seconds`)
  - Background job duration (`petakeu_worker_job_duration_seconds`)
  - Generated GeoJSON payload size (`petakeu_geojson_bytes`)
- [x] **OpenTelemetry Tracing:** OpenTelemetry auto-instrumentation covering HTTP request entry points, PostGIS query spans, Redis operations, and BullMQ worker jobs.
- [x] **Alerting & Dashboarding:** Grafana dashboard and Prometheus alert rules for BullMQ job failure rate spikes (`> 5%`), Excel parsing error spikes, and API response degradation.

---

## 7. Explicitly Deferred Features

The following features have been evaluated and **explicitly deferred** to maintain project focus, simplicity, and architectural stability:

| Feature / Architecture | Status | Justification & Alternative |
| :--- | :---: | :--- |
| **AI / LLM Financial Insights** | 🛑 Deferred | Deterministic statistical validation (quantile bounds, YoY variance percentages, 15% cut calculations) provides guaranteed accuracy and zero hallucination risk for financial auditing. |
| **Microservices Architecture** | 🛑 Deferred | A single modular Express application serving REST endpoints alongside dedicated BullMQ worker processes provides simple deployment, low overhead, and sufficient throughput. |
| **Apache Kafka Message Bus** | 🛑 Deferred | Redis + BullMQ provides reliable distributed queues, retries, and job tracking without the operational complexity of a Kafka cluster. |
| **Kubernetes (K8s) Deployment** | 🛑 Deferred | Docker Compose / Single-node Docker Swarm / Managed container service (e.g. AWS ECS / GCP Cloud Run) is sufficient for current traffic demands. |

## 8. PRD Conformance Release (R4)

The original MVP, analytics, and enterprise milestones are implemented. R4 closes the remaining fidelity gaps between the PRD/design documents and the production APIs.

- [x] **Staged ingestion lifecycle:** upload → parse → review → row correction → warning acknowledgement → atomic confirmation/cancellation.
- [x] **Canonical region aliases:** scoped alias storage, operator creation, admin lifecycle management, and alias-aware validation.
- [x] **Financial source values:** persisted gross, submitted 15% share, net, target, upload provenance, and validation findings while retaining legacy `amount` compatibility.
- [x] **Analytics controls:** period ranges, province filters, six ranking criteria, gross/share/net basis, and reporting-matrix detail endpoints.
- [x] **Report fidelity:** executive summary, rankings, monthly breakdown, target achievement, missing-data audit, and canonical re-import workbook sheets.
- [x] **Frontend workflow:** accessible staged-upload review/correction and interactive analytics matrix/detail controls.
- [ ] **Release verification (staging acceptance pending):** use the checked-in runbook and protected workflow to apply migrations `007_staged_ingestion.sql` and `008_report_filters.sql`, run the live PostgreSQL/Redis/MinIO/BullMQ suites, and retain rollback/backup/restore evidence.

Every upload is staged and needs confirmation. The earlier direct-save mode and its `UPLOAD_REQUIRE_CONFIRMATION` switch were removed.

## 9. Next Milestone — R5 Workflow & Accessibility Release

R5 begins after the R4 staging gate passes. It is a cross-role frontend quality
release for public users, fiscal analysts, operators, and administrators; it
does not change the current REST contracts or database schema.

- [x] **Route-driven navigation:** replace shell-only page state with stable
  deep-linkable routes (`/map`, `/analytics`, `/reports`, `/uploads`, `/about`,
  `/admin/audit`) and preserve period filters in the URL.
- [x] **Role-aware shell:** centralize route metadata and minimum roles, hide
  unauthorized navigation, and expose a clear forbidden state while retaining
  backend RBAC as the authoritative guard.
- [ ] **Workflow resilience (implementation complete; acceptance pending):** make
  staged upload correction, warning acknowledgement, confirmation,
  cancellation, retry, pagination, stale revision, and refresh recovery
  explicit and testable in the UI; validate the complete journey against live
  staging contracts.
- [x] **Accessibility and responsive gates:** support keyboard completion,
  skip-to-content, focus restoration, semantic landmarks, reduced motion,
  readable chart/map alternatives, WCAG 2.1 AA serious/critical scanning, and
  360px/tablet/desktop layout checks.
- [ ] **Release automation (implementation complete; acceptance pending):** run
  route, browser, accessibility, integration, security, and performance
  contracts through CI and the protected staging workflow; retain traces and
  redacted failure evidence for diagnosis.

The route, role, accessibility, workflow-resilience, and release-automation
tracks are implemented and covered by deterministic browser/CI gates. Final R5
acceptance still depends on the live R4 contracts, staging confirmation journey,
and retained CI artifact evidence.

R5 acceptance requires all primary routes to support direct entry and browser
history, all core-role journeys to complete at supported viewports, no serious
or critical automated accessibility violations, and no regression in the R4
integration/security/performance contracts.

---

## 10. Phase 4 — Advanced GovTech & Analytics

Phase 4 addresses documented-but-unimplemented capabilities from the PRD, DESIGN.md,
and ADR decisions. It begins after the R5 release is tagged and production deployment
is stable.

### 4.1 — High-Fidelity Visual Reporting & Template Engine

Transition from `pdfkit` table-only exports to a Puppeteer-based visual rendering
engine capable of snapshotting Leaflet maps, Recharts charts, and custom executive
headers into PDF pages. See ADR-011 (*"Consider Puppeteer for V2 visual reports"*).

- [ ] Puppeteer rendering engine alongside existing PDFKit (`visual-report-worker.ts`)
- [ ] Snapshot Leaflet choropleth + Recharts charts into PDF pages (headless Chrome viewport capture)
- [x] Report-builder template persistence — shared library via `GET/POST/PUT/DELETE /api/report-templates` (migration `019_report_templates_ownership.sql` adds `created_by`/`updated_by` and a case-insensitive unique name index)
- [ ] WYSIWYG report template editor with drag-and-drop sections (`ReportBuilderPage.tsx`); wiring saved templates into report generation (`report_jobs.template_id`) remains
- [ ] Official government headers, digital signature placeholders, configurable annexes
- [x] Migration: `009_report_templates.sql` — template storage table (ownership columns added in `019`)

### 4.2 — Enterprise SSO & Region Delegation

Formalize ADR-007 (Proposed) SAML 2.0 / OIDC SSO integration with Pemprov / Kemendagri
single sign-on and add fine-grained regional scoping for operator accounts.

- [ ] SAML 2.0 / OIDC SSO adapter for government IdP (`sso-adapter.ts`)
- [ ] Token blocklist / revocation infrastructure (Redis-backed revocation set)
- [x] Region-scoped operator accounts (e.g. Province 35 only) — `user_region_scopes` (migration 014), admin page `/admin/region-scopes`, `GET /api/me`
- [ ] Federated user provisioning and attribute mapping

### 4.3 — Power-User Navigation & UX Polish

Implement the Command Palette (`⌘K`) specified in DESIGN.md Section 4.5/8.1, Dark Mode
using the Tailwind token architecture documented in ADR-010, and interactive inline
correction for staged upload validation.

- [x] Global Command Palette (`⌘K` / `Ctrl+K`) — fuzzy region search, recent searches, quick-action triggers
- [ ] Full Dark Mode theme — tokens, charts, map tiles (`VITE_MAP_TILE_URL_DARK`), shell and `ui/` components done; page-level `dark:` sweep remaining
- [ ] Interactive inline spreadsheet correction for staged uploads (replace modal re-upload with editable cells)
- [x] Upload history — "Riwayat" tab on `/uploads` (`?tab=riwayat`, `operator+`)
- [x] YTD radial gauge widget (circular progress for target tracking)

### 4.4 — Dynamic Tax & Fiscal Rules Engine

Generalize the hardcoded 15% cut (ADR-003) into an auditable, versioned rules engine
supporting multiple regional revenue types and implement the Fiscal Responsiveness
Index spatial layer.

- [ ] Versioned, auditable deduction rules table (`010_fiscal_rules.sql`)
- [ ] Multi-rate support across revenue types (PBB-P2, BPHTB, PKB, BBNKB)
- [ ] Fiscal Responsiveness Index (IRF) composite scoring spatial layer
- [x] Jenks Natural Breaks classification option (alternative to quantile, ADR-002)
- [ ] Admin UI for managing cut rules per region/period

---

## 11. Phase 5 — Platform Scale & Operational Maturity

Phase 5 shifts focus from feature delivery to operational excellence, scaling, and
production-grade observability. It begins after Phase 4 features are stable.

### 5.1 — Vector Tiles & Spatial Optimization

Replace full-resolution GeoJSON fetches with Mapbox Vector Tiles (MVT) via PostGIS
`ST_AsMVT` for instantaneous pan/zoom on low-bandwidth networks (ADR-005).

- [ ] PostGIS `ST_AsMVT` tile endpoint (`/api/tiles/{z}/{x}/{y}.pbf`)
- [ ] Dynamic `ST_SimplifyPreserveTopology` by zoom level
- [ ] Frontend Leaflet/MapLibre GL vector tile layer
- [ ] Tippecanoe pre-generation pipeline for static boundaries

### 5.2 — Standalone Worker Container Scaling

Decouple BullMQ workers into dedicated horizontally-scalable containers (ADR-008,
ADR-011) and implement remaining queues.

- [ ] Separate Dockerfile for BullMQ workers (`Dockerfile.worker`)
- [ ] Docker Compose profiles for independent scaling
- [ ] Notification queue — email + WhatsApp dispatch (ADR-008)
- [ ] Maintenance queue — MV refresh, cleanup jobs (ADR-008)
- [ ] Cloud S3 / GCS migration path with CDN for static GeoJSON

### 5.3 — Centralized Observability & Incident Response

Stand up the centralized log aggregation pipeline documented in
`error-handling-observability.md` and connect the OpenTelemetry tracing backend.

- [ ] Fluent-Bit → Elasticsearch → Kibana log aggregation stack
- [ ] OpenTelemetry Collector → Jaeger/Tempo distributed tracing backend
- [ ] DLQ replay/re-drive admin endpoint and UI inspector
- [ ] Write 7 incident runbooks (`/runbooks/*.md`)
- [ ] Alert delivery: PagerDuty, Slack webhook, SMS dispatch

### 5.4 — Advanced Test Automation

Close the test debt documented in `testing-strategy.md` and harden CI.

- [ ] Consumer-driven contract tests (Pact) — web ↔ server
- [ ] Visual regression testing (Playwright screenshots + Percy/Argos)
- [ ] Chaos engineering suite (Redis drop, PG lag, MinIO full)
- [ ] Planned unit suites: `useChoropleth`, `useUploads` hooks
- [ ] Planned unit suites: `region-service`, `upload-service`, `report-service`
- [ ] MSW v1 → v2 migration (ADR-001 debt)
- [ ] CI: test sharding + selective test runs + self-hosted runners

---

## Related Documentation
- [Implementation Checklist](file:///home/noah/project/petakeu/docs/implementation-checklist.md)
- [Testing Strategy](file:///home/noah/project/petakeu/docs/testing-strategy.md)
- [Error Handling & Observability](file:///home/noah/project/petakeu/docs/error-handling-observability.md)
- [Security Specifications](file:///home/noah/project/petakeu/docs/security.md)
- [Data Model & Schema](file:///home/noah/project/petakeu/docs/data-model.md)
