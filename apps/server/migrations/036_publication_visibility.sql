-- When the figures of a publication could be read: they appear with the next refresh of `mv_payments_with_cut`, not at the moment of publication.
-- Manual rollback:
--   ALTER TABLE approval_workflows DROP COLUMN figures_visible_at;
--   DELETE FROM _migrations WHERE name LIKE '036_%';

ALTER TABLE approval_workflows ADD COLUMN IF NOT EXISTS figures_visible_at TIMESTAMPTZ;
-- What was published before this version has long been refreshed.
UPDATE approval_workflows SET figures_visible_at = published_at WHERE status = 'published' AND figures_visible_at IS NULL;
