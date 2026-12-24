-- Official region reference data (38 provinces, 514 kabupaten/kota). The rows and
-- boundaries come from data/regions through the region loader, which records the
-- version it applied in reference_data_versions.
-- Manual rollback:
--   DROP TABLE IF EXISTS reference_data_versions;
--   DROP INDEX IF EXISTS regions_parent_idx;
--   ALTER TABLE regions DROP COLUMN IF EXISTS code_kemendagri;
--   DELETE FROM _migrations WHERE name = '020_region_reference.sql';
--   (Region rows keep their ids, so payments stay attached whichever codes they carry.)
ALTER TABLE regions ADD COLUMN IF NOT EXISTS code_kemendagri TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS regions_code_kemendagri_idx ON regions(code_kemendagri);
CREATE INDEX IF NOT EXISTS regions_parent_idx ON regions(parent_id);
CREATE TABLE IF NOT EXISTS reference_data_versions (
  name TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
