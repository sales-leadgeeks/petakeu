import { getPgPool } from '../db/postgres';
import { AppError } from '../utils/app-error';

import { hasDemoData } from './freshness-service';
import { SqlParams, monthlyTargetSql, regionConditionSql, typedRevenueSql, type RevenueFilter } from './revenue-read-model';
import { assertRequestedRegions, regionScopePredicate } from './scope-service';

import type { FiguresQuery, IntegrationPeriod, IntegrationRegion, IntegrationRevenue, IntegrationRevenueType, IntegrationTargets } from '../types/integration';
import type { UserScope } from '../types/scope';

/** What other systems read: published figures only, whatever the key. */

const PLACE = 'r.code_bps AS code, r.name, p.code_bps AS "provinceCode"';

export async function listIntegrationRegions(scope: UserScope): Promise<IntegrationRegion[]> {
  const { rows } = await getPgPool().query<IntegrationRegion>(
    `SELECT ${PLACE}, r.code_kemendagri AS "kemendagriCode", CASE r.level WHEN 1 THEN 'province' ELSE 'regency' END AS level
       FROM regions r LEFT JOIN regions p ON p.id = r.parent_id
      WHERE r.level IN (1, 2) AND ($1::uuid[] IS NULL OR r.id = ANY($1))
      ORDER BY r.level, r.code_bps`,
    [scope.unrestricted ? null : [...scope.regionIds, ...scope.provinceIds]],
  );
  return rows;
}

export async function listIntegrationRevenueTypes(): Promise<IntegrationRevenueType[]> {
  return (await getPgPool().query<IntegrationRevenueType>('SELECT code, name FROM revenue_types ORDER BY code')).rows;
}

export async function listIntegrationPeriods(scope: UserScope): Promise<IntegrationPeriod[]> {
  const inScope = regionScopePredicate(scope, 'region_id', 1);
  const { rows } = await getPgPool().query<Omit<IntegrationPeriod, 'publishedAt'> & { publishedAt: Date | null }>(
    `WITH published AS (
       SELECT s.period, MAX(w.figures_visible_at) AS at FROM staged_upload_rows s JOIN approval_workflows w ON w.upload_id = s.upload_id AND w.status = 'published'
        WHERE NOT s.excluded AND s.period IS NOT NULL AND ${inScope.clause} GROUP BY s.period)
     SELECT to_char(mv.period, 'YYYY-MM') AS period, COUNT(DISTINCT mv.region_id)::int AS "reportedRegions", MAX(published.at) AS "publishedAt"
       FROM mv_payments_with_cut mv LEFT JOIN published ON published.period = mv.period
      WHERE mv.public_gross_amount IS NOT NULL AND ${inScope.clause.replace('region_id', 'mv.region_id')}
      GROUP BY mv.period ORDER BY mv.period DESC`,
    inScope.params,
  );
  return rows.map((row) => ({ ...row, publishedAt: row.publishedAt?.toISOString() ?? null }));
}

/** Other systems copy what they read, so each answer with figures says when those are invented. */
const demoMark = async (): Promise<{ demo?: true }> => ((await hasDemoData()) ? { demo: true } : {});

/** Refuses a province outside the key's regions, in the same words as one that does not exist. */
async function filterOf(scope: UserScope, query: FiguresQuery): Promise<RevenueFilter> {
  const filter: RevenueFilter = { publishedOnly: true, ...(scope.unrestricted ? {} : { scope: scope.regionIds }) };
  if (query.type) {
    const { rowCount } = await getPgPool().query('SELECT 1 FROM revenue_types WHERE code = $1', [query.type]);
    if (!rowCount) throw new AppError('Jenis penerimaan tidak dikenali', 400);
    filter.revenueTypes = [query.type];
  }
  if (query.province) {
    const { rows } = await getPgPool().query<{ id: string }>('SELECT id::text FROM regions WHERE level = 1 AND code_bps = $1', [query.province]);
    if (scope.unrestricted && !rows[0]) throw new AppError('Provinsi tidak ditemukan', 400);
    assertRequestedRegions(scope, [rows[0]?.id ?? query.province]);
    filter.provinceIds = [rows[0].id];
  }
  return filter;
}

export async function readRevenue(scope: UserScope, query: FiguresQuery): Promise<IntegrationRevenue> {
  const filter = await filterOf(scope, query);
  const params = new SqlParams();
  const revenue = typedRevenueSql(params, filter, [{ from: query.period, to: query.period }]);
  const { rows } = await getPgPool().query<IntegrationRevenue['regions'][number]>(
    `SELECT ${PLACE}, COUNT(v.region_id) > 0 AS reported,
            SUM(v.gross_amount)::text AS gross, SUM(v.share_amount)::text AS "provinceShare", SUM(v.net_amount)::text AS net,
            COALESCE(json_agg(json_build_object('type', v.revenue_type, 'gross', v.gross_amount::text, 'provinceShare', v.share_amount::text, 'net', v.net_amount::text)
                              ORDER BY v.revenue_type) FILTER (WHERE v.region_id IS NOT NULL), '[]') AS "byType"
       FROM regions r LEFT JOIN regions p ON p.id = r.parent_id
       LEFT JOIN ${revenue} v ON v.region_id = r.id
      WHERE ${regionConditionSql(params, filter)}
      GROUP BY r.id, p.code_bps ORDER BY r.code_bps`,
    params.values,
  );
  return { period: query.period, ...(await demoMark()), regions: rows };
}

export async function readTargets(scope: UserScope, query: FiguresQuery): Promise<IntegrationTargets> {
  const filter = await filterOf(scope, query);
  const params = new SqlParams();
  const month = [{ from: query.period, to: query.period }];
  const types = filter.revenueTypes ? `AND t.revenue_type = ANY(${params.add(filter.revenueTypes)}::text[])` : '';
  const { rows } = await getPgPool().query<IntegrationTargets['regions'][number]>(
    `SELECT ${PLACE}, total.target::text AS target,
            COALESCE((SELECT json_agg(json_build_object('type', t.revenue_type, 'target', t.public_target::text) ORDER BY t.revenue_type)
                        FROM target_facts t WHERE t.region_id = r.id AND t.period = ${params.month(query.period)} AND t.public_target IS NOT NULL ${types}), '[]') AS "byType"
       FROM regions r LEFT JOIN regions p ON p.id = r.parent_id
       LEFT JOIN ${monthlyTargetSql(params, filter, month)} total ON total.region_id = r.id
      WHERE ${regionConditionSql(params, filter)}
      ORDER BY r.code_bps`,
    params.values,
  );
  return { period: query.period, ...(await demoMark()), regions: rows };
}
