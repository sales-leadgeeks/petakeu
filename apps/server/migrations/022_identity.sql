-- Accounts, sessions, invitations and password resets. Petakeu now issues its own
-- tokens. Secrets are stored only as hashes: a copy of this table cannot sign anyone in.
--
-- Earlier rows keep the identifiers of the previous token issuer in created_by columns;
-- the API shows those as they are when no account matches.
--
-- Manual rollback:
--   DROP FUNCTION IF EXISTS user_display_name(TEXT);
--   DROP TABLE IF EXISTS login_attempts, user_invites, password_reset_tokens, refresh_tokens, user_sessions, users;
--   DELETE FROM _migrations WHERE name LIKE '022_%';

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL CHECK (email = lower(email)),
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'operator', 'admin')),
  -- NULL: signs in through the identity provider only.
  password_hash TEXT,
  password_changed_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  disabled_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (email);

-- One row per signed-in browser. Revoking it ends access at once.
CREATE TABLE IF NOT EXISTS user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip_address TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions (user_id) WHERE revoked_at IS NULL;

-- Every refresh replaces the token. A used one that comes back later was copied.
CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS refresh_tokens_session_idx ON refresh_tokens (session_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens (user_id);

CREATE TABLE IF NOT EXISTS user_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL CHECK (email = lower(email)),
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'operator', 'admin')),
  -- Empty: all regions.
  region_ids UUID[] NOT NULL DEFAULT '{}',
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS user_invites_open_email_idx
  ON user_invites (email) WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- Keyed by a hash of the address, whether or not it has an account, so that being
-- locked out says nothing about who has one.
CREATE TABLE IF NOT EXISTS login_attempts (
  email_hash TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  last_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ
);

-- What people see where a table stores who did something.
CREATE OR REPLACE FUNCTION user_display_name(actor TEXT) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT name FROM users
      WHERE id = CASE WHEN actor ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN actor::uuid END),
    CASE WHEN actor LIKE 'system:%' THEN 'Sistem' ELSE actor END)
$$;
