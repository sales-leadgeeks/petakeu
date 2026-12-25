-- What the backup container did, so that the app can tell when the last backup is too old.
-- Manual rollback:
--   DROP TABLE backup_runs;
--   DELETE FROM _migrations WHERE name LIKE '037_%';

CREATE TABLE IF NOT EXISTS backup_runs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  finished_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ok BOOLEAN NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS backup_runs_ok_idx ON backup_runs(finished_at DESC) WHERE ok;
