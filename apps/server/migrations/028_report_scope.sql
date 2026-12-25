-- Which regions a finished report contains, so that it disappears for its maker when their regions shrink.
-- Manual rollback: ALTER TABLE report_jobs DROP COLUMN scope_region_ids; DELETE FROM _migrations WHERE name LIKE '028_%';

-- NULL: made without a limit, or before this migration.
ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS scope_region_ids UUID[];
