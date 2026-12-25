-- Messages for people: shown in the app, sent by e-mail, or both, as each person prefers.
-- E-mails wait in the database, written in the same transaction as what they report, so none is lost and none is sent twice.
-- Manual rollback:
--   DROP TABLE outgoing_mails; DROP TABLE notification_preferences; DROP TABLE notifications;
--   DELETE FROM _migrations WHERE name LIKE '030_%';

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body TEXT NOT NULL DEFAULT '',
  -- Path within the app, never another website.
  link TEXT CHECK (link ~ '^/[^/]'),
  dedupe_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_idx ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Only what differs from the defaults in the code.
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  in_app BOOLEAN NOT NULL,
  email BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, kind)
);

CREATE TABLE IF NOT EXISTS outgoing_mails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL,
  -- The account it is for; empty for addresses outside, such as the recipients of a scheduled report.
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  dedupe_key TEXT UNIQUE,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  paragraphs TEXT[] NOT NULL,
  link_label TEXT,
  link TEXT CHECK (link ~ '^/[^/]'),
  -- The file of this report is attached.
  report_id UUID REFERENCES report_jobs(id) ON DELETE SET NULL,
  -- `unknown`: the connection broke while the server was taking the message, so sending again might send it twice.
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sending', 'sent', 'failed', 'unknown')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS outgoing_mails_due_idx ON outgoing_mails(next_attempt_at) WHERE status IN ('waiting', 'sending');
CREATE INDEX IF NOT EXISTS outgoing_mails_created_idx ON outgoing_mails(created_at);
CREATE INDEX IF NOT EXISTS outgoing_mails_report_idx ON outgoing_mails(report_id) WHERE report_id IS NOT NULL;
