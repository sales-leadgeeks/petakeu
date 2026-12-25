-- Rows that say who did what can be added, but not changed or removed, whichever
-- program or person is connected as the application. The one exception is the
-- nightly retention job: it may remove entries of the audit trail that are older
-- than a year. (The owner of the tables can still drop these triggers.)
-- Manual rollback:
--   DROP TRIGGER append_only_rows ON audit_logs, and the same ON approval_workflow_events and fiscal_period_lock_events;
--   DROP TRIGGER append_only_table ON each of these tables; DROP FUNCTION refuse_audit_change();
--   DELETE FROM _migrations WHERE name LIKE '029_%';

CREATE OR REPLACE FUNCTION refuse_audit_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'audit_logs' AND current_setting('petakeu.audit_retention', true) = 'on' THEN
    IF OLD.timestamp < NOW() - INTERVAL '365 days' THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'Rows of % can be added, not changed or removed', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['audit_logs', 'approval_workflow_events', 'fiscal_period_lock_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS append_only_rows ON %I', table_name);
    EXECUTE format('CREATE TRIGGER append_only_rows BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_audit_change()', table_name);
    EXECUTE format('DROP TRIGGER IF EXISTS append_only_table ON %I', table_name);
    EXECUTE format('CREATE TRIGGER append_only_table BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION refuse_audit_change()', table_name);
  END LOOP;
END;
$$;
