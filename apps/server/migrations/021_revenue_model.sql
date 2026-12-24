-- One definition of revenue for every reader:
--   revenue_types   several kinds of revenue per region and month
--   fiscal_rules    the provincial share, by type, place and period
--   payment_facts   the only place that says what gross, share and net mean
--   mv_payments_with_cut   payment_facts per region, month, type and visibility
-- Existing payments become type 'setoran' under the national 15% rule, which is
-- how they were computed.
-- Manual rollback (needs the previous application version):
--   DROP MATERIALIZED VIEW mv_payments_with_cut; DROP VIEW payment_facts;
--   ALTER TABLE payments DROP COLUMN fiscal_rule_id, DROP COLUMN revenue_type;
--   DROP VIEW upload_rows; ALTER TABLE staged_upload_rows DROP COLUMN fiscal_rule_id, DROP COLUMN revenue_type,
--     DROP COLUMN input, DROP COLUMN excluded, DROP COLUMN unchanged; recreate upload_rows as in 007
--   ALTER TABLE revenue_targets DROP COLUMN revenue_type; ALTER TABLE report_jobs DROP COLUMN revenue_types;
--   DROP TABLE fiscal_rules; DROP TABLE revenue_types;
--   Recreate payments_unique_period, revenue_targets_region_period_unique and the view from 001_init.sql.
--   Only possible while no region has two types in the same month and source.
--   DELETE FROM _migrations WHERE name = '021_revenue_model.sql';
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS revenue_types (
  code TEXT PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name TEXT NOT NULL UNIQUE,
  sort_order SMALLINT NOT NULL
);
INSERT INTO revenue_types (code, name, sort_order) VALUES
  ('setoran', 'Setoran', 1),
  ('pbb_p2', 'PBB-P2', 2),
  ('bphtb', 'BPHTB', 3),
  ('pkb', 'PKB', 4),
  ('bbnkb', 'BBNKB', 5)
ON CONFLICT (code) DO NOTHING;

-- Rules are never edited: a change ends one rule and starts the next, so every
-- payment can point at the exact rule that produced its share.
CREATE TABLE IF NOT EXISTS fiscal_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  revenue_type TEXT NULL REFERENCES revenue_types(code),      -- NULL: every type
  region_id UUID NULL REFERENCES regions(id) ON DELETE RESTRICT, -- NULL: national; otherwise a province or kabupaten/kota
  rate NUMERIC(6,5) NOT NULL CHECK (rate >= 0 AND rate <= 1),
  effective_from DATE NOT NULL CHECK (effective_from = date_trunc('month', effective_from)::date),
  effective_to DATE NULL CHECK (effective_to = date_trunc('month', effective_to)::date), -- last month covered
  version INTEGER NOT NULL CHECK (version > 0),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 500),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_by TEXT,
  ended_at TIMESTAMPTZ,
  end_reason TEXT CHECK (char_length(end_reason) BETWEEN 5 AND 500),
  CONSTRAINT fiscal_rules_period_order CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT fiscal_rules_no_overlap EXCLUDE USING gist (
    COALESCE(revenue_type, '*') WITH =,
    COALESCE(region_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
    daterange(effective_from, (effective_to + INTERVAL '1 month')::date, '[)') WITH &&
  )
);
INSERT INTO fiscal_rules (id, rate, effective_from, version, reason, created_by)
SELECT '00000000-0000-4000-8000-000000000015', 0.15, '1900-01-01', 1, 'Bagian provinsi 15% sesuai ADR-003', 'system:migration'
WHERE NOT EXISTS (SELECT 1 FROM fiscal_rules);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS revenue_type TEXT NOT NULL DEFAULT 'setoran' REFERENCES revenue_types(code);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fiscal_rule_id UUID REFERENCES fiscal_rules(id);
UPDATE payments SET fiscal_rule_id = '00000000-0000-4000-8000-000000000015' WHERE fiscal_rule_id IS NULL;
DROP INDEX IF EXISTS payments_unique_period;
CREATE UNIQUE INDEX IF NOT EXISTS payments_identity_idx ON payments(region_id, period, revenue_type, source);

ALTER TABLE staged_upload_rows ADD COLUMN IF NOT EXISTS revenue_type TEXT REFERENCES revenue_types(code);
ALTER TABLE staged_upload_rows ADD COLUMN IF NOT EXISTS fiscal_rule_id UUID REFERENCES fiscal_rules(id);
UPDATE staged_upload_rows SET revenue_type = 'setoran' WHERE revenue_type IS NULL;
-- The values as read from the file, so a row can be validated again at any time.
ALTER TABLE staged_upload_rows ADD COLUMN IF NOT EXISTS input JSONB;
-- Left out by the operator: kept for the record, never saved as a payment.
ALTER TABLE staged_upload_rows ADD COLUMN IF NOT EXISTS excluded BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE staged_upload_rows ADD COLUMN IF NOT EXISTS unchanged BOOLEAN NOT NULL DEFAULT false;
CREATE OR REPLACE VIEW upload_rows AS SELECT * FROM staged_upload_rows;

-- A file that failed or was cancelled may be uploaded again.
DROP INDEX IF EXISTS uploads_hash_idx;
CREATE UNIQUE INDEX IF NOT EXISTS uploads_hash_active_idx ON uploads(hash) WHERE status NOT IN ('failed', 'cancelled');

ALTER TABLE revenue_targets ADD COLUMN IF NOT EXISTS revenue_type TEXT NOT NULL DEFAULT 'setoran' REFERENCES revenue_types(code);
ALTER TABLE revenue_targets DROP CONSTRAINT IF EXISTS revenue_targets_region_period_unique;
CREATE UNIQUE INDEX IF NOT EXISTS revenue_targets_identity_idx ON revenue_targets(region_id, period, revenue_type);

ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS revenue_types TEXT[] NOT NULL DEFAULT ARRAY[]::text[];
-- The page has always offered these report types; the server used to turn them into 'full'.
ALTER TABLE report_jobs DROP CONSTRAINT IF EXISTS report_jobs_report_type_008;
ALTER TABLE report_jobs DROP CONSTRAINT IF EXISTS report_jobs_report_type_021;
ALTER TABLE report_jobs ADD CONSTRAINT report_jobs_report_type_021
  CHECK (report_type IN ('full', 'executive-summary', 'rankings', 'monthly-breakdown', 'target-achievement', 'missing-data'));

-- A locked month is closed for every amount column, for deletes, and for moving
-- a payment into or out of it. Bookkeeping columns (fiscal_rule_id) stay writable.
CREATE OR REPLACE FUNCTION prevent_locked_payment_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM assert_fiscal_period_unlocked(OLD.period);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM assert_fiscal_period_unlocked(NEW.period);
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS payments_fiscal_period_lock ON payments;
CREATE TRIGGER payments_fiscal_period_lock
  BEFORE INSERT OR DELETE OR UPDATE OF region_id, period, amount, gross_amount, share_amount, net_amount,
    target_amount, revenue_type, source, meta ON payments
  FOR EACH ROW EXECUTE FUNCTION prevent_locked_payment_write();

DROP MATERIALIZED VIEW IF EXISTS mv_payments_with_cut;
DROP VIEW IF EXISTS payment_facts;
CREATE VIEW payment_facts AS
SELECT
  p.id AS payment_id,
  p.region_id,
  date_trunc('month', p.period)::date AS period,
  p.revenue_type,
  p.source,
  p.upload_id,
  COALESCE(p.gross_amount, p.amount) AS gross_amount,
  p.share_amount,
  p.net_amount,
  -- Payments from before the approval workflow have none and count as published.
  (w.status IS NULL OR w.status = 'published') AS is_published
FROM payments p
-- A province is the sum of its kabupaten/kota, so only level 2 carries revenue.
JOIN regions r ON r.id = p.region_id AND r.level = 2
LEFT JOIN approval_workflows w ON w.upload_id = p.upload_id;

CREATE MATERIALIZED VIEW mv_payments_with_cut AS
SELECT
  region_id,
  period,
  revenue_type,
  is_published,
  SUM(gross_amount) AS gross_amount,
  SUM(share_amount) AS share_amount,
  SUM(net_amount) AS net_amount
FROM payment_facts
GROUP BY region_id, period, revenue_type, is_published;
CREATE UNIQUE INDEX mv_payments_with_cut_idx ON mv_payments_with_cut(region_id, period, revenue_type, is_published);
CREATE INDEX mv_payments_with_cut_period_idx ON mv_payments_with_cut(period);
