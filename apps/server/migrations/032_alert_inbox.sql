-- Alerts that people can take up: read, acknowledge, assign and reopen.
-- Manual rollback:
--   DROP TABLE alert_reads;
--   ALTER TABLE fiscal_alert_events DROP COLUMN status, DROP COLUMN status_note, DROP COLUMN status_changed_by, DROP COLUMN status_changed_at, DROP COLUMN assigned_to, DROP COLUMN digested_at;
--   DELETE FROM _migrations WHERE name LIKE '032_%';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'fiscal_alert_events' AND column_name = 'status') THEN
    ALTER TABLE fiscal_alert_events
      ADD COLUMN status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'closed')),
      ADD COLUMN status_note TEXT CHECK (char_length(status_note) <= 500),
      ADD COLUMN status_changed_by TEXT,
      ADD COLUMN status_changed_at TIMESTAMPTZ,
      ADD COLUMN assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
      -- When the alert went into the morning summary.
      ADD COLUMN digested_at TIMESTAMPTZ;
    -- Nobody could answer the old ones. The recent ones wait for someone, without a mail about them.
    UPDATE fiscal_alert_events
       SET digested_at = NOW(),
           status = CASE WHEN created_at < NOW() - INTERVAL '30 days' THEN 'closed' ELSE 'open' END,
           status_note = CASE WHEN created_at < NOW() - INTERVAL '30 days' THEN 'Ditutup saat pembaruan karena berumur lebih dari 30 hari' END,
           status_changed_at = CASE WHEN created_at < NOW() - INTERVAL '30 days' THEN NOW() END;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS fiscal_alert_events_status_idx ON fiscal_alert_events(status, created_at DESC);
CREATE INDEX IF NOT EXISTS fiscal_alert_events_assigned_idx ON fiscal_alert_events(assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS fiscal_alert_events_undigested_idx ON fiscal_alert_events(created_at) WHERE digested_at IS NULL;

CREATE TABLE IF NOT EXISTS alert_reads (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alert_id UUID NOT NULL REFERENCES fiscal_alert_events(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, alert_id)
);
CREATE INDEX IF NOT EXISTS alert_reads_alert_idx ON alert_reads(alert_id);
