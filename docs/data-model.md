# Data Model Documentation

Complete reference for Petakeu's data models, entities, relationships, and API contracts.

---

## Conceptual Data Model

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           CONCEPTUAL DATA MODEL                              │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│   ┌──────────────┐         ┌──────────────┐         ┌──────────────┐       │
│   │   REGION     │         │   PAYMENT    │         │   UPLOAD     │       │
│   ├──────────────┤         ├──────────────┤         ├──────────────┤       │
│   │ id (PK)      │◄───────▶│ id (PK)      │         │ id (PK)      │       │
│   │ code_bps (UK)│         │ region_idFK  │         │ filename     │       │
│   │ name         │         │ period       │         │ mimetype     │       │
│   │ level        │         │ amount       │         │ size         │       │
│   │ parent_idFK  │         │ source       │         │ status       │       │
│   │ geom         │         │ meta (JSONB) │         │ hash (UK)    │       │
│   │ created_at   │         │ created_at   │         │ storage_path │       │
│   │ updated_at   │         │ updated_at   │         │ error_count  │       │
│   └──────────────┘         └──────────────┘         │ errors(JSONB)│       │
│          ▲                       ▲                   │ created_at   │       │
│          │                       │                   │ updated_at   │       │
│          │                       │                   └──────────────┘       │
│          │                       │                         ▲              │
│          │                       │                         │              │
│          │              ┌────────┴────────┐                 │              │
│          │              │                 │                 │              │
│          ▼              ▼                 ▼                 ▼              │
│   ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐     │
│   │  MV_PAYMENTS │ │   REPORT     │ │  USER/ROLE   │ │  AUDIT_LOG   │     │
│   │  _WITH_CUT   │ │              │ │  (Planned)   │ │  (Planned)   │     │
│   ├──────────────┤ ├──────────────┤ ├──────────────┤ ├──────────────┤     │
│   │ region_idFK  │ │ id (PK)      │ │ id (PK)      │ │ id (PK)      │     │
│   │ period       │ │ period       │ │ email (UK)   │ │ timestamp    │     │
│   │ amount       │ │ region_ids[] │ │ passwordHash │ │ user_idFK    │     │
│   │ cut_amount   │ │ format       │ │ roles[]      │ │ action       │     │
│   │ net_amount   │ │ status       │ │ regionScope[]│ │ resource     │     │
│   │ class_index  │ │ fileAvailable│ │ created_at   │ │ resourceId   │     │
│   │ bins (JSONB) │ │ requestedAt  │ │ updated_at   │ │ detailsJSONB │     │
│   └──────────────┘ │ expiresAt    │ └──────────────┘ │ ip           │     │
│                    │ summaryJSONB │                  │ userAgent    │     │
│                    └──────────────┘                  └──────────────┘     │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Entity Definitions

### 1. Region

**Purpose**: Indonesian administrative regions with geospatial boundaries

**Table**: `regions`

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `id` | `UUID` | `PK` | Unique identifier (gen_random_uuid()) |
| `code_bps` | `TEXT` | `UNIQUE NOT NULL` | BPS statistical code (e.g., "3171", "3374") |
| `name` | `TEXT` | `NOT NULL` | Official region name |
| `level` | `SMALLINT` | `NOT NULL CHECK (1-4)` | 1=Province, 2=Regency/City, 3=District, 4=Village |
| `parent_id` | `UUID` | `FK → regions.id` | Parent region (NULL for provinces) |
| `geom` | `GEOMETRY(MultiPolygon, 4326)` | `NOT NULL` | PostGIS geometry in WGS84 |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | Last update timestamp |

**Indexes**:
- `regions_level_idx` ON `level`
- `regions_geom_idx` ON `geom USING GIST`

**Hierarchy Example**:
```
Province (level=1)
  └── Regency (level=2, parent_id=province)
       └── District (level=3, parent_id=regency)
            └── Village (level=4, parent_id=district)
```

**API Representation**:
```typescript
interface Region {
  id: string;           // UUID
  code: string;         // code_bps
  name: string;
  level: "province" | "regency" | "district" | "village";
  parentId: string | null;
}
```

---

### 2. Payment

**Table**: `payments`. One row per kabupaten/kota, month, revenue type and source: gross, provincial share and net revenue, the
fiscal rule the share was computed with, and the upload it came from. Columns, keys and the `payment_facts` view are
described in [Database Schema](database-schema.md#2-payments---payment-records).

---

### 3. Upload

**Purpose**: Track Excel file uploads, processing status, and validation errors

**Table**: `uploads`

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `id` | `UUID` | `PK` | Unique identifier (upload_id) |
| `filename` | `TEXT` | `NOT NULL` | Original filename |
| `mimetype` | `TEXT` | `NOT NULL` | MIME type |
| `size_bytes` | `INTEGER` | `NOT NULL` | File size in bytes |
| `status` | `TEXT` | `NOT NULL DEFAULT 'queued'` | `queued`, `processing`, `parsed`, `persisted`, `failed` |
| `hash` | `TEXT` | `UNIQUE NOT NULL` | SHA-256 for deduplication |
| `storage_path` | `TEXT` | `NOT NULL` | MinIO/S3 object path |
| `error_count` | `INTEGER` | `DEFAULT 0` | Number of validation errors |
| `errors` | `JSONB` | | Array of `{row, column, message}` |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | Upload timestamp |
| `updated_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | Last status update |

**Status Transitions**:
```
queued ──(1.5s)──▶ processing ──(2s)──▶ parsed
                              │
                              └──(on error)──▶ failed
```

**Error JSON Structure**:
```json
[
  {"row": 12, "column": "nominal", "message": "Nilai negatif tidak diperbolehkan"},
  {"row": 25, "column": "periode", "message": "Format periode harus YYYY-MM"}
]
```

**API Representation**:
```typescript
interface UploadRecord {
  uploadId: string;
  filename: string;
  status: "queued" | "processing" | "parsed" | "failed";
  errorCount: number;
  createdAt: string;
  updatedAt: string;
  fileUrl: string | null;
  errors?: UploadErrorDetail[];
}

interface UploadErrorDetail {
  row: number;
  column: string;
  message: string;
}
```

---

### 4. Report

**Purpose**: Asynchronous report generation jobs

**Table**: `report_jobs`

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `id` | `UUID` | `PK` | Unique identifier (job_id) |
| `period` | `TEXT` | `NOT NULL` | Report period (YYYY-MM) |
| `region_ids` | `TEXT[]` | `NOT NULL` | Array of region IDs |
| `format` | `TEXT` | `NOT NULL CHECK IN ('pdf','excel')` | Output format |
| `status` | `TEXT` | `DEFAULT 'queued'` | `queued`, `processing`, `completed`, `failed` |
| `file_key` | `TEXT` | | File in the reports bucket, handed out by `GET /api/reports/:id/file` until `expires_at` (30 days) |
| `requested_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | Job creation time |
| `updated_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | Last status update |
| `expires_at` | `TIMESTAMPTZ` | | URL expiration timestamp |
| `summary` | `JSONB` | | Report summary data |
| `requested_by` | `TEXT` | | JWT `sub` of the requester (migration 010); the owner for scheduled jobs; `NULL` for legacy rows (admin-only) |

**Status Transitions**:
```
queued ──(2s)──▶ processing ──(3s)──▶ completed ──(30 days)──▶ without file
                              │
                              └──(on error)──▶ failed
```

**Summary JSON Structure**:
```json
{
  "totalsByRegion": [
    {"regionId": "...", "regionName": "Jakarta", "total": 1000000000, "changePercentage": 5.2}
  ],
  "topGainers": [...],
  "topDecliners": [...],
  "lastTwelveMonths": [
    {"period": "2024-09", "total": 950000000},
    {"period": "2024-10", "total": 1000000000}
  ]
}
```

**API Representation**:
```typescript
interface ReportJob {
  jobId: string;
  period: string;
  regionIds: string[];
  format: "pdf" | "excel";
  status: "queued" | "processing" | "completed" | "failed";
  fileAvailable: boolean;
  requestedAt: string;
  updatedAt: string;
  expiresAt: string | null;
  expired: boolean;
  summary: ReportSummary;
  requestedBy?: string;   // requester `sub`; non-admins only see their own jobs
  errorMessage?: string;  // mapped from `report_jobs.error` for failed jobs
}
```

---

### 5. Materialized View: mv_payments_with_cut

Gross, share and net per region, month and revenue type, for all confirmed data and separately for what is published. See
[Database Schema](database-schema.md#9-payment_facts-and-mv_payments_with_cut).

---

### 6. Users, sessions and invitations

Migrations 022, 024, 025 and 026. Passwords, tokens and codes are stored as hashes; the authenticator secret is encrypted.

| Table | Holds |
|-------|-------|
| `users` | One row per person: `email` (lower case, unique), `name`, `role`, `password_hash`, `totp_secret`, `disabled_at` |
| `user_sessions` | One row per signed-in browser, with `last_used_at`, `expires_at`, `revoked_at`, address and browser |
| `refresh_tokens` | Hashes of the tokens a session has used; `used_at` marks spent ones |
| `password_reset_tokens` | One-time links, valid one hour |
| `user_recovery_codes` | Hashes of the ten codes that replace a lost authenticator app, each usable once |
| `user_invites` | Open and answered invitations with role and `region_ids` (empty: all regions), valid seven days |
| `user_identities` | Who a person is at the connected identity provider (`issuer`, `subject`) |
| `login_attempts` | Failed sign-ins per hashed address, with or without an account |

| Role | Permissions |
|------|-------------|
| `admin` | Approval, publishing, period locks, targets, fiscal rules, accounts and audit |
| `operator` | Uploads, corrections, targets, approval submission and review |
| `viewer` | All figures, analytics and reports |
| `public` | Visitors without an account: published classes without rupiah |

`user_display_name(id)` turns the actor ids stored in other tables into names.

---

### 7. Revenue Target

**Table**: `revenue_targets`

Gross targets per region, month and revenue type. Analytics, rankings and reports compare each one with revenue of the
same month and type.

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `id` | `UUID` | `PK` | Target identifier |
| `region_id` | `UUID` | `FK → regions.id ON DELETE CASCADE` | Target region |
| `period` | `DATE` | `NOT NULL`, first day of month | Target month |
| `revenue_type` | `TEXT` | `FK → revenue_types.code` | Kind of revenue |
| `target` | `NUMERIC(18,2)` | `NOT NULL CHECK (target >= 0)` | Gross revenue target in IDR |
| `created_by` / `updated_by` | `TEXT` | `NOT NULL` | JWT subject that wrote the value |

Unique key: `(region_id, period, revenue_type)`.

---

### 8. Approval Workflow

**Tables**: `approval_workflows`, `approval_workflow_events`

Each upload can have one workflow. Status transitions are strictly ordered:
`draft` → `under_review` → `approved` → `published`. Every transition records
the actor, role, notes, metadata, and timestamp in the append-only event table.

**Personal data — `approval_workflow_events.metadata.submitterEmail`:** on
`submit` events the metadata JSONB carries the submitter's e-mail address.

- *Source:* the submitter's account at submit time. The claim is unverified
  client input, so it is validated with `isSafeEmailAddress` (single plain
  address, at most 254 characters, no CR/LF) before it is stored and again
  before it is used as a `to:` address.
- *Purpose:* history only. Messages about an upload go to the submitter's account
  (see [Notifications](notifications.md)). Addresses are never written to logs.
- *Retention:* follows the `approval_workflow_events` table (append-only, no
  separate expiry). No column or migration is involved; dev users created by
  `AUTH_DISABLED` have no e-mail, so the key is simply absent.

---

### 9. Fiscal Period Lock

**Tables**: `fiscal_period_locks`, `fiscal_period_lock_events`

An active row in `fiscal_period_locks` prevents writes to payments, reports,
targets, and approval workflows for that month. Lock and unlock actions are
retained as append-only events so the current state can be audited.

---

### 10. Audit Log

**Table**: `audit_logs`

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `id` | `UUID` | `PK` | Unique identifier |
| `timestamp` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Event timestamp |
| `event` | `TEXT` | `NOT NULL` | Event category |
| `request_id` | `TEXT` | | Correlation identifier |
| `user_id` | `TEXT` | | JWT subject or system actor |
| `action` | `TEXT` | `NOT NULL` | HTTP or domain action |
| `resource` / `resource_id` | `TEXT` | | Affected resource |
| `endpoint` / `method` | `TEXT` | `NOT NULL` | Request route and HTTP method |
| `status_code` | `INTEGER` | | HTTP response status |
| `ip_address` / `user_agent` | `TEXT` | | Request origin metadata |
| `details` | `JSONB` | | Structured event metadata |

Rows are written by `middleware/audit.ts` for every mutating request
(`POST`/`PUT`/`PATCH`/`DELETE`) and by explicit `logAudit` calls. Reads
(`GET /api/audit-logs`) are not audited, with one exception: the admin Excel
export `GET /api/audit-logs/export` records itself as
`event = 'audit_logs.export'`, `action = 'export'`, `resource = 'audit_logs'`,
`details = { filters, rowCount, truncated, outcome }` where `outcome` is
`completed`, `aborted` (client disconnected) or `failed`. The export orders by
`(timestamp DESC, id DESC)` and pages with an id-based keyset cursor (the
cursor's `timestamp` is re-read from the row, so microsecond ties are never
skipped); `audit_logs_timestamp_idx` serves the scan. At most the 50,000 newest
matching rows are exported (`truncated = true` when more exist).

---

### 11. Region Scope

**Table**: `user_region_scopes` (migration 014)

| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `user_sub` | `TEXT` | PK part | `users.id` as text |
| `region_id` | `UUID` | PK part, `FK → regions.id ON DELETE RESTRICT` | Allowed province or regency |
| `created_by` | `TEXT` | `NOT NULL` | Admin who assigned the row |
| `created_at` | `TIMESTAMPTZ` | `DEFAULT NOW()` | Assignment time |

Effective scope: admin → unrestricted; user with zero rows → unrestricted;
otherwise the rows with every region below them (`regions.parent_id`).

---

### 12. Reporting-Matrix Note

**Table**: `reporting_matrix_notes` (migration 012) — one note (1-2000 chars) per
`(region_id, period)`, with `created_by`/`updated_by` (JWT `sub`) and timestamps.
Writes are audited (`event: 'reporting_note'`).

---

### 13. Saved View

**Table**: `saved_views` (migration 013) — `{ user_sub, page ('map'|'analytics'),
name (1-80 chars), params JSONB, visibility ('private'|'team') }`, unique per `(user_sub, page, name)`.

---

### 13a. Report Template

**Table**: `report_templates` (migration 009; ownership in migration 019) —
`{ id, name, description, layout_config, branding_config, is_default, created_by,
updated_by }`, name unique case-insensitively (`report_templates_name_lower_idx`).
Shared library: read by `operator+`, written by `admin` only.

---

### 14. Fiscal Alert Event

**Table**: `fiscal_alert_events` (migration 011) — one row per
`(region_id, period, category)` with `category` `red`/`orange`, `irf` and `reasons`.
Since migration 032 people take alerts up: `status` (`open`, `acknowledged`, `closed`) with a note, who changed it and when,
and `assigned_to`. `alert_reads` holds who has read which. An alert closes by itself when a corrected upload removes its cause.
`channels` is no longer written; the next release removes it.

### 15. Report Schedule

**Table**: `report_schedules` (migration 031): what to report, when (`cadence`, `day`, `time_of_day`, `timezone`), to whom (`recipients`), and `next_run_at`.
A run makes an ordinary `report_jobs` row with `schedule_id` and `scheduled_for`. Its id is derived from both, so no run happens twice.
A monthly run reports the month before the moment it was due, however late it starts; missed months are made up for.
A schedule reads with the rights its owner has at that moment, and stops when the owner may no longer plan reports.

### 16. Notification and Outgoing Mail

**Tables**: `notifications`, `notification_preferences`, `outgoing_mails` (migration 030). See [Notifications](notifications.md).

---

## API Data Contracts

### Request/Response Types

#### Regions API
```typescript
// GET /api/regions
interface RegionsResponse {
  data: Region[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

// GET /api/regions/:id/summary
interface RegionSummaryResponse {
  region: Region;
  totalAmount: number;
  cut15Amount: number;
  netAmount: number;
  trend: { period: string; amount: number }[];
  monthlyBreakdown: {
    period: string;
    amount: number;
    cut15Amount: number;
    netAmount: number;
  }[];
  lastUpdated: string;
  reportUrl: string;
}
```

#### Geography API
```typescript
// GET /api/geo/choropleth
interface ChoroplethResponse {
  type: "FeatureCollection";
  features: ChoroplethFeature[];
  metadata: {
    period: string;
    legend: LegendDefinition;
    public: boolean;
    warnings?: string[];
    scenario?: string;
  };
}

interface ChoroplethFeature {
  type: "Feature";
  id: string;
  geometry: GeoJSON.MultiPolygon | GeoJSON.Polygon;
  properties: {
    regionId: string;
    name: string;
    centroid: [number, number];
    classIndex: number;
    classLabel: string;
    value?: number;
    normalizedValue?: number;
    sparkline?: number[];
  };
}

interface LegendDefinition {
  method: "quantile";
  bins: number[];
  labels: string[];
  ranges: { min: number; max: number; label: string }[];
}
```

#### Upload API
```typescript
// POST /api/uploads
interface UploadResponse {
  uploadId: string;
  status: string;
  hash: string;
}

// GET /api/uploads
interface UploadsResponse {
  data: UploadRecord[];
}
```

#### Report API
```typescript
// POST /api/reports/export
interface ReportRequest {
  regionId: string;
  periodFrom: string;  // YYYY-MM
  periodTo: string;    // YYYY-MM
  format: "pdf" | "excel";
}

interface ReportJobResponse {
  jobId: string;
}

// GET /api/reports
interface ReportsResponse {
  data: ReportJob[];
}
```

#### Fiscal API (Extended)
```typescript
// GET /api/rank
interface RankingResponse {
  data: RankingItem[];
}

interface RankingItem {
  regionId: string;
  regionName: string;
  target: number;
  realization: number;
  percentage: number;
  yoy: number;
  rank: number;
}

// GET /api/surplus-defisit
interface SurplusDeficitResponse {
  data: SurplusDeficitItem[];
}

interface SurplusDeficitItem {
  regionId: string;
  regionName: string;
  surplus: number;
  deficit: number;
  ytd: number;
}
```

#### Analytics API
```typescript
// GET /api/analytics/overview
interface AnalyticsOverviewResponse {
  filters: { period: string; from: string; to: string; provinceIds: string[] };
  kpis: {
    nationalTotal: number;
    momGrowth: number;
    reportingCoverage: number;
    reportingExpected: number | null;  // regions expected to report
    reportingSubmitted: number | null; // regions that submitted
    outlierRegions: unknown[];
  };
  monthlyTrend: unknown[];
  targetVsActual: unknown;
  crossProvinceComparison: unknown[];
  yoyComparison: unknown;
  reportingMatrix: unknown;
}

// GET /api/analytics/targets and POST /api/analytics/targets
interface RevenueTargetInput {
  regionId: string;
  period: string; // YYYY-MM
  target: number;
}
```

#### Governance API
```typescript
// GET /api/approvals?status=&period=&page=&pageSize=   (operator, admin; scoped operators see in-scope uploads only)
//   -> { data: ApprovalWorkflowListItem[]; total: number; page: number; pageSize: number }
//   ApprovalWorkflowListItem = ApprovalWorkflow & { upload: { filename, createdBy, rowCount, confirmedAt } }
// GET /api/approvals/uploads/:workflowId   (viewer+)
// GET /api/approvals/periods/locks   (viewer+) -> { data: { period, lockedAt, lockedBy, reason? }[] }
// POST /api/approvals/uploads/:uploadId/submit
// POST /api/approvals/uploads/:workflowId/review
// POST /api/approvals/uploads/:workflowId/approve
// POST /api/approvals/uploads/:workflowId/publish
// POST /api/approvals/periods/:period/lock|unlock
interface ApprovalReviewInput {
  notes?: string;
  metadata?: Record<string, unknown>;
}
```

---

#### Notes, Saved Views, Scope, Freshness, Alerts
```typescript
// GET    /api/analytics/reporting-matrix/:regionId/:period  -> detail gains `note: { note, updatedBy, updatedAt } | null`
// PUT    /api/analytics/reporting-matrix/:regionId/:period/note   (operator+) body { note } -> 200 { data: note }
// DELETE /api/analytics/reporting-matrix/:regionId/:period/note   (operator+) -> 204
// GET    /api/saved-views?page=map|analytics   (viewer+) -> { data: SavedView[] } (own views, and shared ones whose regions the reader may see)
// POST   /api/saved-views   (viewer+) body { page, name, params, visibility? } -> 201; 409 on duplicate name
// PATCH  /api/saved-views/:id   (owner; admin once shared) body { name?, params?, visibility? } -> 200; 403 when only readable
// DELETE /api/saved-views/:id   (owner; admin once shared) -> 204; 404 when not visible
// GET    /api/me   (any authenticated role)
//   -> { data: { sub, email, name, role, scope: { unrestricted, regionIds, regions: { regionId, name, level }[] } } }
// PUT    /api/users/:id/regions   (admin) body { regionIds: string[] } ([] means all regions)
// GET    /api/meta/freshness   (any authenticated role, incl. public)
//   -> { data: { dataAsOf: string | null; mvRefreshedAt: string | null; lastUploadId: string | null } }
// GET    /api/meta/health   (viewer+) -> { data: SystemHealth } (200 or 503; details stripped)
// GET    /api/report-templates      (operator+) -> { data: ReportTemplate[] }
// POST   /api/report-templates      (admin) body { name, description?, layoutConfig, brandingConfig, isDefault? } -> 201; 409 on duplicate name
// PUT    /api/report-templates/:id  (admin) -> 200
// GET    /api/report-templates/preview-data?period=   (operator+) -> { data: PrintableReport }, one month of real figures
// GET    /api/print/report   (token of the server's own browser) -> { data: PrintableReport }
// DELETE /api/report-templates/:id  (admin) -> 204
// GET    /api/alerts?status&category&period&assigned=me&unread=true&page   (viewer+)
//   -> { data: Alert[], meta: { counts: { open, acknowledged, closed }, total, page, pageSize } }
// POST   /api/alerts/read { ids? }   (viewer+) -> 204
// POST   /api/alerts/:id/acknowledge | /reopen { note? }, /assign { userId | null }   (operator+) -> { data: Alert }
// GET    /api/alerts/:id/assignees   (operator+) -> { data: { id, name }[] }
// GET    /api/notifications?before=<id>, /summary, /preferences; POST /read { ids? }; PUT /preferences/:kind { inApp, email }   (viewer+)
// GET    /api/report-schedules   (operator+) -> { data: ReportSchedule[], meta: { mailConfigured, recipientDomains } }
// POST   /api/report-schedules; PUT, DELETE /:id; POST /:id/run -> 202   (operator+; own schedules, administrators all)
// GET    /api/reports/:id/file   (owner or admin) -> the file
```

---

## Data Flow Summary

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐     ┌─────────────────┐
│   Excel     │────▶│   Upload    │────▶│  Payments   │────▶│ mv_payments_    │
│   File      │     │   Record    │     │   Table     │     │ with_cut (MV)   │
└─────────────┘     └─────────────┘     └─────────────┘     └────────┬────────┘
                                                                       │
                                              ┌────────────────────────┘
                                              ▼
                                    ┌─────────────────┐
                                    │  Choropleth API │
                                    │ /api/geo/...    │
                                    └────────┬────────┘
                                             │
                        ┌────────────────────┼────────────────────┐
                        ▼                    ▼                    ▼
                  ┌──────────┐         ┌──────────┐         ┌──────────┐
                  │  Map     │         │  Region  │         │  Legend  │
                  │  View    │         │  Detail  │         │  Component│
                  └──────────┘         └──────────┘         └──────────┘
```

---

## Validation Rules Summary

| Entity | Rule |
|--------|------|
| Region | `code_bps` unique, `level` 1-4, `geom` valid MultiPolygon |
| Payment | `amount` >= 0, `period` valid date, `source` non-empty, unique per region/period/source |
| Upload | `.xlsx` only, ≤10MB, SHA-256 unique, required headers |
| Report | `region_ids` exist, `periodFrom` <= `periodTo`, valid format |
| Revenue target | `target` >= 0, month-normalized period, unique per region/period |
| Approval | only `draft → under_review → approved → published`; events immutable |
| Fiscal lock | month-normalized period; locked periods reject protected writes |
| Staged upload | blocking errors prevent confirmation; warnings require acknowledgement; row revisions are optimistic-locked |
| Region alias | normalized alias is unique within level/parent scope while active |
| Reporting note | 1-2000 characters, one per region/month |
| Saved view | name 1-80 characters, unique per user/page; page `map` or `analytics` |
| Region scope | 0-200 region UUIDs per user; `ON DELETE RESTRICT` on regions |
| Alert event | unique per region/period/category; category `red` or `orange` |

---

## Versioning & Migration Notes

| Version | Changes |
|---------|---------|
| 1.0 (v1) | Initial schema: regions, payments, uploads, `report_jobs`, MV |
| 1.1 (applied) | Audit log table and middleware (`004_audit_logs.sql`) |
| 1.2 (applied) | Revenue targets for analytics (`005_analytics_targets.sql`) |
| 1.3 (applied) | Approval workflows and fiscal-period locks (`006_approval_workflow.sql`) |
| 1.4 (pending release) | Staged ingestion, canonical aliases, and source financial values (`007_staged_ingestion.sql`) |
| 1.5 (pending release) | Persisted report-builder filters (`008_report_filters.sql`) |
| 1.6 (pending release) | `report_jobs.requested_by` (`010`), `fiscal_alert_events` (`011`), `reporting_matrix_notes` (`012`), `saved_views` (`013`), `user_region_scopes` (`014`) |
| 1.7 (pending release) | `report_templates` ownership columns and unique name index (`019`) |
| 1.8 (pending release) | Official regions (`020`); revenue types, fiscal rules and one definition of revenue (`021`); accounts, sessions and invitations (`022`); corrections (`023`) |
| 2.0 (future) | Historical boundary changes table and optional payment partitioning |

---

## References

- [Database Schema Documentation](./database-schema.md) - Full SQL definitions
- [API Documentation](./api/openapi.yaml) - OpenAPI 3.1 specification
- [ADR-005](./adr/005-postgis-for-geospatial-data.md) - PostGIS decision
- [ADR-006](./adr/006-materialized-view-for-aggregations.md) - MV decision
