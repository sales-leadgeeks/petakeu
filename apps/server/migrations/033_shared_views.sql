-- Saved views that the whole team can open.
-- Manual rollback:
--   ALTER TABLE saved_views DROP COLUMN visibility; DELETE FROM _migrations WHERE name LIKE '033_%';

ALTER TABLE saved_views ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'team'));
CREATE INDEX IF NOT EXISTS saved_views_team_idx ON saved_views(page, name) WHERE visibility = 'team';
