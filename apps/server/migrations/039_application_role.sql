-- The server connects as a role that may read and write rows and nothing else; db/application-role.ts
-- makes it and gives it its rights. Refreshing a view takes its owner, so these two run as theirs.
-- Safe to run again.
--
-- Manual rollback:
--   ALTER FUNCTION refresh_mv_payments_with_cut() SECURITY INVOKER RESET search_path;
--   ALTER FUNCTION refresh_monthly_figures() SECURITY INVOKER RESET search_path;
--   DELETE FROM _migrations WHERE name LIKE '039_%';

ALTER FUNCTION refresh_mv_payments_with_cut() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION refresh_monthly_figures() SECURITY DEFINER SET search_path = public, pg_temp;
