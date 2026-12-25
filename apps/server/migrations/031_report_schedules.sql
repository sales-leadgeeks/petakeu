-- Reports on a schedule, files served by the API instead of by public links, and reports on locked months.
-- Manual rollback:
--   DROP TABLE report_schedules CASCADE; ALTER TABLE report_jobs DROP COLUMN file_key, DROP COLUMN branding, DROP COLUMN schedule_id, DROP COLUMN scheduled_for;
--   recreate prevent_locked_report_write and report_jobs_fiscal_period_lock as in 006; DELETE FROM _migrations WHERE name LIKE '031_%';

-- A lock protects the figures of a month. Reading them, and so making a report, is always allowed.
DROP TRIGGER IF EXISTS report_jobs_fiscal_period_lock ON report_jobs;
DROP FUNCTION IF EXISTS prevent_locked_report_write();

CREATE TABLE IF NOT EXISTS report_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'monthly')),
  -- Weekly: 1 is Monday. Monthly: day of the month; the last day in shorter months.
  day SMALLINT NOT NULL,
  time_of_day TIME NOT NULL,
  timezone TEXT NOT NULL CHECK (timezone IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  recipients TEXT[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 20),
  format TEXT NOT NULL CHECK (format IN ('pdf', 'excel')),
  -- Empty: every region the owner may see.
  region_ids UUID[] NOT NULL DEFAULT ARRAY[]::uuid[],
  province_ids UUID[] NOT NULL DEFAULT ARRAY[]::uuid[],
  revenue_types TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  ranking_criterion TEXT NOT NULL DEFAULT 'total',
  amount_basis TEXT NOT NULL DEFAULT 'gross',
  report_type TEXT NOT NULL DEFAULT 'full',
  template_id UUID REFERENCES report_templates(id) ON DELETE SET NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  next_run_at TIMESTAMPTZ NOT NULL,
  -- After a failed start: not again before this moment. `next_run_at` stays, because it decides which month is reported.
  retry_at TIMESTAMPTZ,
  last_run_at TIMESTAMPTZ,
  last_status TEXT CHECK (last_status IN ('running', 'sent', 'failed')),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((cadence = 'weekly' AND day BETWEEN 1 AND 7) OR (cadence = 'monthly' AND day BETWEEN 1 AND 31))
);
CREATE INDEX IF NOT EXISTS report_schedules_due_idx ON report_schedules(next_run_at) WHERE enabled;
CREATE INDEX IF NOT EXISTS report_schedules_owner_idx ON report_schedules(owner_id, name);

-- `download_url` stays for the previous version, in case of a rollback; nothing reads it any more.
ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS file_key TEXT;
ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS branding JSONB;
ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS schedule_id UUID REFERENCES report_schedules(id) ON DELETE SET NULL;
ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ;
-- `expires_at` keeps its default for the previous version. This one sets it when the report is finished.
CREATE INDEX IF NOT EXISTS report_jobs_schedule_idx ON report_jobs(schedule_id, requested_at DESC) WHERE schedule_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS report_jobs_unfinished_idx ON report_jobs(updated_at) WHERE status IN ('queued', 'processing');
CREATE INDEX IF NOT EXISTS report_jobs_files_idx ON report_jobs(expires_at) WHERE file_key IS NOT NULL;
UPDATE report_jobs SET file_key = id::text || CASE format WHEN 'excel' THEN '.xlsx' ELSE '.pdf' END
 WHERE status = 'completed' AND file_key IS NULL AND download_url IS NOT NULL AND expires_at > NOW();
