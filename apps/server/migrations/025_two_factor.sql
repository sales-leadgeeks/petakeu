-- Second factor: time-based codes from an authenticator app, and recovery codes.
-- Manual rollback:
--   DROP TABLE IF EXISTS user_recovery_codes;
--   ALTER TABLE users DROP COLUMN totp_secret, DROP COLUMN totp_enabled_at, DROP COLUMN totp_last_step;
--   ALTER TABLE user_sessions DROP COLUMN second_factor; DELETE FROM _migrations WHERE name LIKE '025_%';

-- Encrypted with a key derived from AUTH_SECRET.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
-- NULL while the app has not yet shown a correct code.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ;
-- The time step of the last accepted code: each code works once.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;

-- Whether this sign-in proved a second factor, here or at the identity provider.
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS second_factor BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS user_recovery_codes (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, code_hash)
);
