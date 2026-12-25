-- For other systems: keys that read published figures, and calls to them when new figures are published.
-- Calls wait in the database, written in the same transaction as the publication, so none is lost.
-- Manual rollback:
--   DROP TABLE webhook_deliveries; DROP TABLE webhooks; DROP TABLE api_keys;
--   DELETE FROM _migrations WHERE name LIKE '035_%';

CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  -- SHA-256. The key itself is shown once and kept nowhere.
  key_hash TEXT NOT NULL UNIQUE,
  -- Its last characters, to recognise it by.
  hint TEXT NOT NULL,
  permissions TEXT[] NOT NULL CHECK (permissions <@ ARRAY['revenue:read', 'targets:read']),
  -- Empty: all regions.
  region_ids UUID[] NOT NULL DEFAULT '{}',
  requests_per_minute INTEGER NOT NULL DEFAULT 120 CHECK (requests_per_minute BETWEEN 1 AND 600),
  expires_at TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_by TEXT,
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  url TEXT NOT NULL CHECK (char_length(url) <= 2000),
  -- Encrypted with AUTH_SECRET: needed again to sign each call.
  secret TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id UUID NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sending', 'delivered', 'failed', 'dismissed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  -- What the other side answered, or why it was not reached.
  last_result TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx ON webhook_deliveries(next_attempt_at) WHERE status IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS webhook_deliveries_webhook_idx ON webhook_deliveries(webhook_id, created_at DESC);
