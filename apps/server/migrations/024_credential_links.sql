-- Who made a password link, and which refresh token replaced which.
-- Manual rollback:
--   ALTER TABLE password_reset_tokens DROP COLUMN created_by; ALTER TABLE refresh_tokens DROP COLUMN parent_hash;
--   recreate user_display_name as in 022; DELETE FROM _migrations WHERE name LIKE '024_%';

-- NULL: the owner asked for it on the sign-in page.
ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS created_by TEXT;

-- Two tokens with the same parent that are both used belong to two different holders.
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS parent_hash TEXT;
CREATE INDEX IF NOT EXISTS refresh_tokens_parent_idx ON refresh_tokens (parent_hash) WHERE parent_hash IS NOT NULL;

-- Links from before this migration do not say who made them.
DELETE FROM password_reset_tokens WHERE created_by IS NULL;

-- People with the same name are told apart by their address.
CREATE OR REPLACE FUNCTION user_display_name(actor TEXT) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT CASE WHEN EXISTS (SELECT 1 FROM users other WHERE lower(other.name) = lower(u.name) AND other.id <> u.id)
                 THEN u.name || ' (' || u.email || ')' ELSE u.name END
       FROM users u
      WHERE u.id = CASE WHEN actor ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN actor::uuid END),
    CASE WHEN actor LIKE 'system:%' THEN 'Sistem' ELSE actor END)
$$;
