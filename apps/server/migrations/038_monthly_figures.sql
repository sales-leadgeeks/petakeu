-- One row for each region and month, with all types of revenue added up and the targets beside them.
-- Rankings, matrices and trends used to add up the same rows of mv_payments_with_cut for every
-- question: 80,000 of them for two years of the whole country.
--
-- Manual rollback:
--   CREATE OR REPLACE FUNCTION refresh_mv_payments_with_cut() RETURNS void LANGUAGE plpgsql AS
--     $$ BEGIN REFRESH MATERIALIZED VIEW CONCURRENTLY mv_payments_with_cut; END; $$;
--   DROP FUNCTION refresh_monthly_figures();
--   DROP MATERIALIZED VIEW mv_monthly_figures;
--   DROP INDEX payments_warnings_idx;
--   DELETE FROM _migrations WHERE name LIKE '038_%';

CREATE MATERIALIZED VIEW IF NOT EXISTS mv_monthly_figures AS
WITH revenue AS (
  SELECT region_id, period,
         SUM(gross_amount) AS gross_amount, SUM(share_amount) AS share_amount, SUM(net_amount) AS net_amount,
         BOOL_AND(is_published) AS is_published, STRING_AGG(revenue_type, ',' ORDER BY revenue_type) AS types,
         -- What visitors see: only types that were published at some time, with the figures published last.
         SUM(public_gross_amount) AS public_gross_amount, SUM(public_share_amount) AS public_share_amount, SUM(public_net_amount) AS public_net_amount,
         BOOL_AND(is_published) FILTER (WHERE public_gross_amount IS NOT NULL) AS public_is_published,
         STRING_AGG(revenue_type, ',' ORDER BY revenue_type) FILTER (WHERE public_gross_amount IS NOT NULL) AS public_types
    FROM mv_payments_with_cut
   GROUP BY region_id, period
), targets AS (
  -- `targeted_gross` is the revenue of just the types that have a target.
  SELECT t.region_id, t.period,
         SUM(t.target) AS target, SUM(v.gross_amount) FILTER (WHERE t.target IS NOT NULL) AS targeted_gross,
         SUM(t.public_target) AS public_target, SUM(v.public_gross_amount) FILTER (WHERE t.public_target IS NOT NULL) AS public_targeted_gross
    FROM target_facts t LEFT JOIN mv_payments_with_cut v USING (region_id, period, revenue_type)
   GROUP BY t.region_id, t.period
)
SELECT region_id, period, gross_amount, share_amount, net_amount, is_published, types,
       public_gross_amount, public_share_amount, public_net_amount, public_is_published, public_types,
       target, targeted_gross, public_target, public_targeted_gross
  FROM revenue FULL JOIN targets USING (region_id, period);

CREATE UNIQUE INDEX IF NOT EXISTS mv_monthly_figures_idx ON mv_monthly_figures(region_id, period);
CREATE INDEX IF NOT EXISTS mv_monthly_figures_period_idx ON mv_monthly_figures(period);

-- The matrix marks reports that were saved with a warning. They are few, and were looked for in all payments of the months.
CREATE INDEX IF NOT EXISTS payments_warnings_idx ON payments(period, region_id)
 WHERE jsonb_typeof(meta->'validationWarnings') = 'array' AND meta->'validationWarnings' <> '[]'::jsonb;

-- Enough after a change to targets, which mv_payments_with_cut does not hold.
--
-- One refresh at a time, and the lock is a statement of its own: REFRESH decides which figures it
-- sees before it waits for another one, and would put those from before the other one back.
CREATE OR REPLACE FUNCTION refresh_monthly_figures() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('petakeu:refresh-figures'));
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_monthly_figures;
END;
$$;

-- Both in one transaction, so that nobody reads types and sums that do not belong together.
CREATE OR REPLACE FUNCTION refresh_mv_payments_with_cut() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('petakeu:refresh-figures'));
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_payments_with_cut;
  PERFORM refresh_monthly_figures();
END;
$$;
