-- Whether the owner has confirmed that the recovery codes are written down.
-- Manual rollback: ALTER TABLE users DROP COLUMN recovery_codes_kept_at; DELETE FROM _migrations WHERE name LIKE '027_%';
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_codes_kept_at TIMESTAMPTZ;
