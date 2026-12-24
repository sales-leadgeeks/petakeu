-- Lets people correct what the first version made permanent:
--   a fiscal rule can be replaced in the very month it started (the wrong one is kept, marked void);
--   a file that was saved can be uploaded again, for example after a rule changed;
--   a target from an upload reaches visitors when that upload is published, as its figures do.
-- Manual rollback:
--   DROP VIEW target_facts;
--   ALTER TABLE revenue_targets DROP COLUMN upload_id, DROP COLUMN published_target;
--   DROP INDEX uploads_hash_in_progress_idx; recreate uploads_hash_active_idx as in 021 (needs one saved upload per hash)
--   DELETE FROM fiscal_rules WHERE voided; ALTER TABLE fiscal_rules DROP COLUMN voided (drops the constraint);
--   recreate fiscal_rules_no_overlap as in 021; DELETE FROM _migrations WHERE name LIKE '023_%';

ALTER TABLE fiscal_rules ADD COLUMN IF NOT EXISTS voided BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE fiscal_rules DROP CONSTRAINT IF EXISTS fiscal_rules_no_overlap;
ALTER TABLE fiscal_rules ADD CONSTRAINT fiscal_rules_no_overlap EXCLUDE USING gist (
  COALESCE(revenue_type, '*') WITH =,
  COALESCE(region_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
  daterange(effective_from, (effective_to + INTERVAL '1 month')::date, '[)') WITH &&
) WHERE (NOT voided);

DROP INDEX IF EXISTS uploads_hash_active_idx;
CREATE UNIQUE INDEX IF NOT EXISTS uploads_hash_in_progress_idx ON uploads(hash)
  WHERE status NOT IN ('failed', 'cancelled', 'persisted');

ALTER TABLE revenue_targets ADD COLUMN IF NOT EXISTS upload_id UUID REFERENCES uploads(id) ON DELETE SET NULL;
ALTER TABLE revenue_targets ADD COLUMN IF NOT EXISTS published_target NUMERIC(18,2);

-- Targets set by hand have no upload and apply at once, as before.
CREATE OR REPLACE VIEW target_facts AS
SELECT
  t.region_id,
  t.period,
  t.revenue_type,
  t.target,
  CASE WHEN t.upload_id IS NULL OR w.status = 'published' THEN t.target ELSE t.published_target END AS public_target
FROM revenue_targets t
LEFT JOIN approval_workflows w ON w.upload_id = t.upload_id;
