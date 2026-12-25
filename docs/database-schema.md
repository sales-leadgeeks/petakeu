# Database Schema Documentation

Complete reference for the Petakeu PostgreSQL/PostGIS database schema.

---

## Entity Relationship Diagram

```mermaid
erDiagram
    regions ||--o{ regions : "parent"
    regions ||--o{ payments : "has"
    payments }|--|| regions : "belongs to"
    uploads ||--o{ payments : "produces"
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
        geometry geom
        timestamptz created_at
        timestamptz updated_at
    }
    
    payments {
        uuid id PK
        uuid region_id FK
        date period
        numeric amount
        numeric gross_amount
        numeric share_amount
        numeric net_amount
        numeric target_amount
        numeric published_gross_amount
        text revenue_type FK
        uuid fiscal_rule_id FK
        uuid upload_id FK
        text source
        jsonb meta
        timestamptz created_at
        timestamptz updated_at
    }
    
    uploads {
        uuid id PK
        text filename
        text mimetype
        integer size_bytes
        text status
        text hash UK
        text storage_path
        integer error_count
        jsonb errors
        timestamptz created_at
        timestamptz updated_at
    }
    
    report_jobs {
        uuid id PK
        text period
        text period_from
        text period_to
        text[] region_ids
        text[] province_ids
        text format
        text status
        text ranking_criterion
        text amount_basis
        text report_type
        text download_url
        timestamptz requested_at
        timestamptz updated_at
        timestamptz expires_at
        jsonb summary
    }

    revenue_targets {
        uuid id PK
        uuid region_id FK
        date period
        text revenue_type FK
        numeric target
    }

    revenue_types {
        text code PK
        text name
    }

    fiscal_rules {
        uuid id PK
        text revenue_type FK
        uuid region_id FK
        numeric rate
        date effective_from
        date effective_to
        integer version
    }

    approval_workflows {
        uuid id PK
        uuid upload_id FK
        text status
        date period
    }

    approval_workflow_events {
        uuid id PK
        uuid workflow_id FK
        text event_type
        text actor_role
    }

    fiscal_period_locks {
        date period PK
        text locked_by
        text reason
    }
    
    mv_payments_with_cut {
        uuid region_id
        date period
        text revenue_type
        boolean is_published
        numeric gross_amount
        numeric share_amount
        numeric net_amount
        numeric public_gross_amount
    }
```

---

## Table Definitions

### 1. `regions` - Administrative Boundaries

Stores Indonesian administrative regions (province, regency, district, village) with PostGIS geometry.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY` | Unique identifier (gen_random_uuid()) |
| `code_bps` | `TEXT` | `UNIQUE NOT NULL` | BPS statistical code (e.g., "3171", "3374") |
| `name` | `TEXT` | `NOT NULL` | Official region name |
| `level` | `SMALLINT` | `NOT NULL CHECK (1-4)` | 1=province, 2=regency, 3=district, 4=village |
| `parent_id` | `UUID` | `FK → regions.id ON DELETE SET NULL` | Parent region (province for regencies) |
| `geom` | `GEOMETRY(MultiPolygon, 4326)` | `NOT NULL` | PostGIS geometry in WGS84 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

**Indexes:**
- `regions_level_idx` ON `level` - Filter by administrative level
- `regions_geom_idx` ON `geom USING GIST` - Spatial queries (bounding box, contains, intersects)

**Sample Data:**
```sql
INSERT INTO regions (id, code_bps, name, level, parent_id, geom) VALUES
  ('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', '31', 'DKI Jakarta', 1, NULL, ST_GeomFromText('MULTIPOLYGON(((...)))', 4326)),
  ('b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12', '3171', 'Kota Jakarta Selatan', 2, 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', ST_GeomFromText('MULTIPOLYGON(((...)))', 4326));
```

---

### 2. `payments` - Payment Records

Stores raw payment data from Excel uploads after validation and parsing.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY` | Unique identifier |
| `region_id` | `UUID` | `NOT NULL FK → regions.id ON DELETE CASCADE` | Reference to region |
| `period` | `DATE` | `NOT NULL` | First day of month (e.g., 2025-08-01) |
| `amount` | `NUMERIC(18,2)` | `NOT NULL CHECK (amount >= 0)` | Backward-compatible gross payment amount in IDR |
| `gross_amount` | `NUMERIC(18,2)` | `NOT NULL CHECK (gross_amount >= 0)` | Canonical source gross amount |
| `share_amount` | `NUMERIC(18,2)` | `NOT NULL CHECK (share_amount >= 0)` | Provincial share: from the file, or gross × the rate of the fiscal rule |
| `net_amount` | `NUMERIC(18,2)` | `NOT NULL CHECK (net_amount >= 0)` | Canonical net amount after share |
| `target_amount` | `NUMERIC(18,2)` | `CHECK (target_amount IS NULL OR target_amount >= 0)` | Target in the file, for the record; `revenue_targets` holds the target in force |
| `revenue_type` | `TEXT` | `NOT NULL FK → revenue_types.code DEFAULT 'setoran'` | Kind of revenue |
| `fiscal_rule_id` | `UUID` | `FK → fiscal_rules.id` | The rule the share was computed with |
| `published_gross_amount`, `published_share_amount`, `published_net_amount` | `NUMERIC(18,2)` | | The figures published before a correction that is not published yet |
| `upload_id` | `UUID` | `FK → uploads.id ON DELETE SET NULL` | Upload provenance |
| `source` | `TEXT` | `NOT NULL` | Payment source (e.g., "PAD", "DBH", "DAU", "DAK", "Lainnya") |
| `meta` | `JSONB` | `NOT NULL DEFAULT '{}'` | Additional metadata (sheet name, row number, etc.) |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last update timestamp |

**Indexes:**
- `payments_identity_idx` ON `(region_id, period, revenue_type, source)` UNIQUE - One payment per region, month, type and source
- `payments_period_idx` ON `period` - Time-range queries

Confirming an upload replaces the payment with the same region, month, type and source, and keeps the figures that were
published before (`confirmUpload` in `services/upload-service.ts`).

---

### 3. `uploads` - File Upload Tracking

Tracks Excel file uploads, processing status, and validation errors.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY` | Unique identifier (upload_id) |
| `filename` | `TEXT` | `NOT NULL` | Original filename |
| `mimetype` | `TEXT` | `NOT NULL` | MIME type (application/vnd.openxmlformats-officedocument.spreadsheetml.sheet) |
| `size_bytes` | `INTEGER` | `NOT NULL` | File size in bytes |
| `status` | `TEXT` | `NOT NULL DEFAULT 'queued'` | `queued`, `processing`, `parsing`, `parsed`, `awaiting_confirmation`, `committing`, `persisted`, `failed`, `cancelled` |
| `hash` | `TEXT` | `UNIQUE NOT NULL` | SHA-256 hash for deduplication |
| `storage_path` | `TEXT` | `NOT NULL` | Path in object storage (MinIO/S3) |
| `error_count` | `INTEGER` | `NOT NULL DEFAULT 0` | Number of validation errors |
| `errors` | `JSONB` | - | Array of error details: `[{row, column, message}]` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Upload timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last status update |

**Error JSON Structure:**
```json
[
  {"row": 12, "column": "nominal", "message": "Nilai negatif tidak diperbolehkan"},
  {"row": 25, "column": "periode", "message": "Format periode harus YYYY-MM"}
]
```

Staged uploads also retain lifecycle actors/timestamps, row and warning
counters, and immutable findings in `upload_validation_findings`. Normalized
rows are stored in `staged_upload_rows` until atomic confirmation writes to
`payments`.

### 3a. `region_aliases` - Canonical Import Aliases

Stores active, scope-aware aliases for BPS regions. The unique active index is
scoped by normalized alias, administrative level, and parent province.

---

### 4. `report_jobs` - Report Generation Jobs

Tracks asynchronous report generation jobs.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY` | Unique identifier (job_id) |
| `period` | `TEXT` | `NOT NULL` | Report period (YYYY-MM) |
| `period_from` / `period_to` | `TEXT` | - | Inclusive report range (YYYY-MM) |
| `region_ids` | `TEXT[]` | `NOT NULL` | Array of region IDs included |
| `province_ids` | `TEXT[]` | `NOT NULL DEFAULT '{}'` | Optional province filters |
| `format` | `TEXT` | `NOT NULL CHECK (pdf, excel)` | Output format |
| `status` | `TEXT` | `NOT NULL DEFAULT 'queued'` | `queued`, `processing`, `completed`, `failed` |
| `ranking_criterion` | `TEXT` | `NOT NULL DEFAULT 'total'` | Ranking metric used in the export |
| `amount_basis` | `TEXT` | `NOT NULL DEFAULT 'gross'` | `gross`, `share`, or `net` |
| `report_type` | `TEXT` | `NOT NULL DEFAULT 'full'` | `executive-summary`, `full`, or `missing-data` |
| `file_key` | `TEXT` | - | File in the reports bucket (migration 031) |
| `schedule_id` / `scheduled_for` | `UUID` / `TIMESTAMPTZ` | - | The schedule and moment this report was made for; the id is derived from both |
| `download_url` | `TEXT` | - | No longer written. The next release removes it |
| `requested_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Job creation time |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Last status update |
| `expires_at` | `TIMESTAMPTZ` | - | When the file is removed, 30 days after completion |
| `summary` | `JSONB` | - | Report summary data (totals, trends, etc.) |
| `requested_by` | `TEXT` | - | Account that asked for it (migration 010), for a schedule its owner. Older rows may hold `system:scheduler` or `NULL`. Non-admins only see their own jobs; `NULL` and `system:*` rows are admin-only. Index `report_jobs_requested_by_idx (requested_by, requested_at DESC)`. |

**Summary JSON Structure:**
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

---

### 5. `audit_logs` - Immutable Request Audit Trail

Migration `004_audit_logs.sql` creates the append-only request audit table.
It retains the event, actor, request correlation ID, endpoint, response status,
origin metadata, and structured details used by the audit query API.

### 6. `revenue_targets` - Monthly Analytics Targets

One non-negative gross target per `(region_id, period, revenue_type)`. The period is
the first day of its month; `region_id` references `regions(id)` with `ON DELETE CASCADE`.
A target is compared with revenue of the same month and type only. The view `target_facts` adds `public_target`: what visitors'
percentages use while an uploaded target awaits publication.

### 6a. `revenue_types` and `fiscal_rules`

`revenue_types` lists the kinds of revenue: `setoran` (default), `pbb_p2`, `bphtb`, `pkb`, `bbnkb`.

`fiscal_rules` holds the provincial share as a fraction (`rate`, five decimals) for a `revenue_type` (`NULL`: all), a
`region_id` (`NULL`: national; otherwise a province or kabupaten/kota) and the months `effective_from` to `effective_to`
(`NULL`: open). An exclusion constraint rejects two rules for the same scope in the same month. Rules are never edited:
a change ends one version and adds the next, and `voided` marks one that was replaced in the month it started. See [ADR-012](adr/012-fiscal-rules-and-one-revenue-model.md).

### 7. `approval_workflows` and `approval_workflow_events`

Migration `006_approval_workflow.sql` stores one workflow per upload and an
append-only transition history. Valid statuses are `draft`, `under_review`,
`approved`, and `published`; invalid transitions and event mutation are
rejected by database triggers.

### 8. `fiscal_period_locks` and `fiscal_period_lock_events`

The active lock table contains one row per locked month. The event table
retains lock/unlock history. Database triggers call
`assert_fiscal_period_unlocked()` before writes to payments, report jobs,
revenue targets, and approval workflows.

### 8a. `fiscal_alert_events` - Idempotent IRF Alerts

Migration `011_fiscal_alert_events.sql`. One row per `(region_id, period, category)`
(unique), written by the alert evaluator (`alert-service.ts`) after an MV refresh
or an upload confirmation.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Event identifier |
| `region_id` | `UUID` | `NOT NULL REFERENCES regions(id) ON DELETE CASCADE` | Region |
| `period` | `DATE` | `NOT NULL`, first day of month | Evaluated month |
| `category` | `TEXT` | `NOT NULL CHECK IN ('red','orange')` | DefisitWatch category |
| `irf` | `NUMERIC(5,2)` | `NOT NULL` | IRF score at insertion |
| `reasons` | `JSONB` | `NOT NULL DEFAULT '[]'` | Reason strings |
| `channels` | `TEXT[]` | `NOT NULL DEFAULT '{}'` | Channels already delivered (`email`, `whatsapp`); a row without `email` is pending |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Insertion time |

Indexes: `fiscal_alert_events_created_idx (created_at DESC)`,
partial `fiscal_alert_events_unsent_idx (period) WHERE NOT ('email' = ANY(channels))`.

### 8b. `reporting_matrix_notes` - Reporting-Matrix Cell Notes

Migration `012_reporting_matrix_notes.sql`. One free-text note per region and
month, unique on `(region_id, period)`; no period-lock trigger.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Note identifier |
| `region_id` | `UUID` | `NOT NULL REFERENCES regions(id) ON DELETE CASCADE` | Region |
| `period` | `DATE` | `NOT NULL`, first day of month | Month |
| `note` | `TEXT` | `NOT NULL CHECK (char_length(note) BETWEEN 1 AND 2000)` | Note text |
| `created_by` / `updated_by` | `TEXT` | `NOT NULL` | JWT `sub` of the writer |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Timestamps |

### 8c. `saved_views` - Per-User Saved Views

Migration `013_saved_views.sql`. Named URL filter sets per user and page,
unique on `(user_sub, page, name)` (that index also serves `(user_sub, page)` lookups).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | View identifier |
| `user_sub` | `TEXT` | `NOT NULL` | Owner (JWT `sub`) |
| `page` | `TEXT` | `NOT NULL CHECK IN ('map','analytics')` | Page the view belongs to |
| `name` | `TEXT` | `NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80)` | Display name |
| `params` | `JSONB` | `NOT NULL DEFAULT '{}'` | Whitelisted URL params (map: `period`, `region`, `jenis`; analytics: `period`, `from`, `to`, `prov`, `rank`, `basis`, `jenis`) |
| `visibility` | `TEXT` | `NOT NULL DEFAULT 'private'` | `private`, or `team` for everyone who may see the regions it names (migration 033) |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Timestamps |

### 8d. `user_region_scopes` - Region-Scoped Operator Accounts

Migration `014_user_region_scopes.sql`. Source of truth for a user's region
scope, keyed by JWT `sub`. A user with no rows (and every admin) is unrestricted.
Rows are expanded to all descendant regions via `regions.parent_id`.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `user_sub` | `TEXT` | `NOT NULL`, part of PK | User (JWT `sub`) |
| `region_id` | `UUID` | `NOT NULL REFERENCES regions(id) ON DELETE RESTRICT`, part of PK | Allowed region (province or regency) |
| `created_by` | `TEXT` | `NOT NULL` | Admin who assigned it |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Assignment time |

Primary key `(user_sub, region_id)`; index `user_region_scopes_region_idx (region_id)`.
`ON DELETE RESTRICT` prevents a region deletion from silently removing an
operator's last scope row (which would make them unrestricted).

### 8e. `report_templates` - Report-Builder Templates

Created in `009_report_templates.sql`; ownership added in
`019_report_templates_ownership.sql`. One shared library (not per-user). Reports and schedules
name one in `template_id`; its layout then decides their contents ([ADR-014](adr/014-reports-drawn-by-a-browser.md)).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Template identifier |
| `name` | `TEXT` | `NOT NULL` | Display name (unique case-insensitively) |
| `description` | `TEXT` | | Optional description |
| `layout_config` | `JSONB` | `NOT NULL DEFAULT '[]'` | Section layout |
| `branding_config` | `JSONB` | `NOT NULL DEFAULT '{}'` | Branding/header options |
| `is_default` | `BOOLEAN` | `NOT NULL DEFAULT false` | At most one default |
| `created_by` / `updated_by` | `TEXT` | nullable | JWT `sub` of creator / last editor (added in 019) |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Timestamps |

Indexes: `report_templates_default_idx` (unique partial on `is_default = true`),
`report_templates_created_at_idx`, and `report_templates_name_lower_idx`
(`UNIQUE (lower(name))`, 019; existing duplicate names are suffixed with the first 8
characters of their id before the index is created). `report_jobs.template_id`
references this table (`ON DELETE SET NULL`).

### 9. `payment_facts`, `mv_payments_with_cut` and `mv_monthly_figures`

`payment_facts` is a view with one row per payment of a kabupaten/kota. It is the only place that defines gross, share, net
and published. `mv_payments_with_cut` sums it, and is read only through `services/revenue-read-model.ts`.

| Column | Type | Description |
|--------|------|-------------|
| `region_id`, `period`, `revenue_type` | `UUID`, `DATE`, `TEXT` | Unique key |
| `is_published` | `BOOLEAN` | False while any part is confirmed but not published |
| `gross_amount`, `share_amount`, `net_amount` | `NUMERIC` | All confirmed data |
| `public_gross_amount`, `public_share_amount`, `public_net_amount` | `NUMERIC` | What visitors may see; `NULL` when nothing was published |

A region without a report has no row, which is different from a row with 0.

`mv_monthly_figures` has one row per region and month: the same amounts with all types added up, `types` (which they are),
and `target` with `targeted_gross`, the revenue of just the types that have a target; all of it once more with `public_`.
Questions that name no type read this one. It is refreshed with the other, and by itself after a change to targets:
`SELECT refresh_monthly_figures()`.

**Refresh Function:**
```sql
-- Both views, in one transaction
SELECT refresh_mv_payments_with_cut();
```

**Refresh Triggers:**
- After an upload is confirmed or published
- Every 15 minutes, as a safety net
- On-demand via admin API

---

## Data Dictionary

### Region Levels

| Level | Code | Name (ID) | Name (EN) | Example |
|-------|------|-----------|-----------|---------|
| 1 | `province` | Provinsi | Province | DKI Jakarta |
| 2 | `regency` | Kabupaten/Kota | Regency/City | Kota Semarang |
| 3 | `district` | Kecamatan | District | Semarang Selatan |
| 4 | `village` | Kelurahan/Desa | Village | Mugassari |

### Payment Sources

| Source Code | Description (ID) | Description (EN) |
|-------------|------------------|------------------|
| `PAD` | Pendapatan Asli Daerah | Local Own-Source Revenue |
| `DBH` | Dana Bagi Hasil | Revenue Sharing Fund |
| `DAU` | Dana Alokasi Umum | General Allocation Fund |
| `DAK` | Dana Alokasi Khusus | Special Allocation Fund |
| `Lainnya` | Sumber Lainnya | Other Sources |

### Upload Statuses

| Status | Description | Next States |
|--------|-------------|-------------|
| `queued` | File received, waiting for processing | `processing` |
| `processing` | Parser running | `parsed`, `failed` |
| `parsed` | Successfully processed, data in `payments` | - |
| `failed` | Validation/parsing errors | - |

### Report Statuses

| Status | Description | Download URL |
|--------|-------------|--------------|
| `queued` | Job created, waiting for worker | - |
| `processing` | Generating report | - |
| `completed` | Ready for download | `GET /api/reports/:id/file`, 30 days |
| `failed` | Generation error | - |

---

## Common Queries

### Get Regions with Parent Names
```sql
SELECT 
  r.id, r.code_bps, r.name, r.level,
  p.name AS parent_name
FROM regions r
LEFT JOIN regions p ON r.parent_id = p.id
WHERE r.level = 2
ORDER BY r.code_bps;
```

### Monthly Payment Summary by Region
```sql
SELECT 
  r.name,
  date_trunc('month', p.period)::date AS month,
  SUM(p.amount) AS total_amount
FROM payments p
JOIN regions r ON p.region_id = r.id
WHERE p.period >= '2025-01-01' AND p.period < '2025-12-01'
GROUP BY r.id, r.name, month
ORDER BY month, r.name;
```

### Revenue per Region (using the Materialized View)
```sql
SELECT r.name, SUM(m.gross_amount) AS gross, SUM(m.share_amount) AS share, SUM(m.net_amount) AS net
  FROM regions r
  LEFT JOIN mv_payments_with_cut m ON m.region_id = r.id AND m.period = '2025-08-01'
 WHERE r.level = 2
 GROUP BY r.id, r.name;   -- NULL: belum lapor
```

### Region Detail with Trends
```sql
SELECT 
  date_trunc('month', period)::date AS month,
  SUM(amount) AS total_amount
FROM payments
WHERE region_id = $1
  AND period >= $2
  AND period <= $3
GROUP BY month
ORDER BY month;
```

---

## Migration Notes

### Version 1 (Initial - `001_init.sql`)
- All tables created
- PostGIS extension enabled
- Materialized view with quantile classification
- Refresh function created

### Version 2 (`002_uploads_reports.sql`) ✅ Applied
- `uploads` table with status tracking, storage path, file URL, and JSONB error details
- `report_jobs` table with format, download_url, expiry, and JSONB summary
- `_migrations` tracking table auto-created by `src/db/migrate.ts`
- Migrations now run automatically at server startup — no manual `psql` required

### Applied Migrations
| Version | Description | Status |
|---------|-------------|--------|
| 003 | RankFin gamification tables and indexes | Applied |
| 004 | Immutable request audit trail (`audit_logs`) | Applied |
| 005 | Monthly analytics targets (`revenue_targets`) | Applied |
| 006 | Approval workflow, fiscal-period locks, and write-protection triggers | Applied |
| 010 | `report_jobs.requested_by` + index (per-user report scoping) | Pending release |
| 011 | `fiscal_alert_events` (idempotent IRF alerts) | Pending release |
| 012 | `reporting_matrix_notes` (reporting-matrix cell notes) | Pending release |
| 013 | `saved_views` (per-user saved views) | Pending release |
| 014 | `user_region_scopes` (region-scoped operator accounts) | Pending release |
| 019 | `report_templates` ownership columns (`created_by`, `updated_by`) + unique `lower(name)` index | Pending release |
| 020 | Official region reference: BPS codes, names, boundaries and aliases | Pending release |
| 021 | Revenue types, fiscal rules, `payment_facts`, rebuilt `mv_payments_with_cut`, targets per type, stricter period locks | Pending release |

### Future Migrations

| Version | Description | Status |
|---------|-------------|--------|
| 022 | Accounts, sessions, password resets, invitations and sign-in attempts | Pending release |
| 023 | Void fiscal rules, repeated uploads of a saved file, targets published with their upload (`target_facts`) | Pending release |
| 024 | Who made a password link; which refresh token replaced which | Pending release |
| 025 | `users.totp_*`, `user_sessions.second_factor`, `user_recovery_codes` | Pending release |
| 026 | `user_identities`; `user_sessions.ends_at` | Pending release |
| 027 | `users.recovery_codes_kept_at` | Pending release |
| 028 | `report_jobs.scope_region_ids` | Pending release |
| 029 | Triggers `append_only_rows` and `append_only_table` on `audit_logs`, `approval_workflow_events`, `fiscal_period_lock_events` | Pending release |
| 030 | `notifications`, `notification_preferences`, `outgoing_mails` | Pending release |
| 031 | `report_schedules`; `report_jobs.file_key`, `branding`, `schedule_id`, `scheduled_for`; locked months no longer stop reports | Pending release |
| 032 | `fiscal_alert_events.status`, `status_note`, `status_changed_by`, `status_changed_at`, `assigned_to`, `digested_at`; `alert_reads` | Pending release |
| 033 | `saved_views.visibility` (`private` or `team`) | Pending release |
| 034 | `system_failure` and `requeues` on `uploads` and `report_jobs`; mails can be `dismissed` | Pending release |
| 035 | `api_keys`, `webhooks`, `webhook_deliveries` | Pending release |
| 036 | `approval_workflows.figures_visible_at` | Pending release |
| 037 | `backup_runs` | Pending release |
| 038 | `mv_monthly_figures`; `payments_warnings_idx` | Pending release |
| 039 | The refresh functions run as their owner, for the role `petakeu_app` | Pending release |

---

## Performance Considerations

1. **Materialized View**: Primary query path for choropleth. Refresh CONCURRENTLY to avoid locks.
2. **GIST Index**: Essential for spatial queries on `regions.geom`.
3. **Unique Index**: `payments_identity_idx` prevents duplicates and speeds upserts.
4. **Partitioning**: Consider partitioning `payments` by `period` when >10M rows.
5. **Connections**: each process has a pool of its own, which turns JIT off with a startup option.

What this gives with five years of figures is in [Performance](performance.md).

---

## Backup & Recovery

```bash
# Full backup
pg_dump -h localhost -U petakeu -d petakeu > backup_$(date +%Y%m%d).sql

# Schema only
pg_dump -h localhost -U petakeu -d petakeu --schema-only > schema.sql

# Data only (exclude materialized view)
pg_dump -h localhost -U petakeu -d petakeu --data-only --exclude-table=mv_payments_with_cut > data.sql

# Restore
psql -h localhost -U petakeu -d petakeu < backup_20250803.sql
```

**Point-in-Time Recovery**: Enable WAL archiving on production PostgreSQL.
