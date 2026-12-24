-- Sign-in through an agency's own identity provider (OpenID Connect).
-- Manual rollback:
--   DROP TABLE IF EXISTS user_identities; ALTER TABLE user_sessions DROP COLUMN ends_at;
--   DELETE FROM _migrations WHERE name LIKE '026_%';

CREATE TABLE IF NOT EXISTS user_identities (
  issuer TEXT NOT NULL,
  -- The provider's permanent id of the person. E-mail addresses are given to someone else at times.
  subject TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (issuer, subject),
  UNIQUE (user_id, issuer)
);

-- A session never lives past this, however busy. NULL: the general limit.
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ;
