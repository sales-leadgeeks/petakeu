-- Work that failed because of the system, not because of its contents: kept for an administrator to try again or to dismiss.
-- Manual rollback:
--   DELETE FROM outgoing_mails WHERE status = 'dismissed';
--   ALTER TABLE outgoing_mails DROP CONSTRAINT outgoing_mails_status_034;
--   ALTER TABLE outgoing_mails ADD CONSTRAINT outgoing_mails_status_check CHECK (status IN ('waiting', 'sending', 'sent', 'failed', 'unknown'));
--   ALTER TABLE uploads DROP COLUMN system_failure, DROP COLUMN requeues; ALTER TABLE report_jobs DROP COLUMN system_failure, DROP COLUMN requeues;
--   DELETE FROM _migrations WHERE name LIKE '034_%';

-- What went wrong, for the administrator. NULL: nothing, or the file or request itself was the problem.
ALTER TABLE uploads ADD COLUMN IF NOT EXISTS system_failure TEXT;
ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS system_failure TEXT;
-- How often the work was put back because it had vanished from the queue. Work that brings the server down must not come back for ever.
ALTER TABLE uploads ADD COLUMN IF NOT EXISTS requeues INTEGER NOT NULL DEFAULT 0;
ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS requeues INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS uploads_system_failure_idx ON uploads(updated_at) WHERE system_failure IS NOT NULL;
CREATE INDEX IF NOT EXISTS report_jobs_system_failure_idx ON report_jobs(updated_at) WHERE system_failure IS NOT NULL;

ALTER TABLE outgoing_mails DROP CONSTRAINT IF EXISTS outgoing_mails_status_check;
ALTER TABLE outgoing_mails DROP CONSTRAINT IF EXISTS outgoing_mails_status_034;
ALTER TABLE outgoing_mails ADD CONSTRAINT outgoing_mails_status_034 CHECK (status IN ('waiting', 'sending', 'sent', 'failed', 'unknown', 'dismissed'));
CREATE INDEX IF NOT EXISTS outgoing_mails_undelivered_idx ON outgoing_mails(created_at) WHERE status IN ('failed', 'unknown');
