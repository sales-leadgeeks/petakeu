import { getPgPool } from '../db/postgres';
import {
  SqlParams,
  deriveMetrics,
  fetchRegionWindows,
  monthlyRevenueSql,
  monthlyTargetSql,
  rankRegions,
  regionConditionSql,
  targetTotals,
  type RankedRegion,
  type RegionMetrics,
  type RevenueFilter,
} from '../services/revenue-read-model';
import { sumAmounts, toAmount } from '../utils/money';
import { previousRange } from '../utils/period';

import type { AmountBasis, RankingCriterion } from '../types/revenue';

export const RANKING_SIZE = 10;

export interface ReportQuery extends RevenueFilter {
  from: string;
  to: string;
  amountBasis: AmountBasis;
  rankingCriterion: RankingCriterion;
}

export interface ReportRegion extends RegionMetrics {
  share: number | null;
  net: number | null;
}

export interface ReportMonth {
  period: string;
  gross: number | null;
  share: number | null;
  net: number | null;
  target: number | null;
  reported: number;
  expected: number;
}

export interface MissingReport {
  period: string;
  regionCode: string;
  regionName: string;
  provinceName: string;
}

/** One stored payment, complete enough to be imported again without a difference. */
export interface ReportPayment {
  period: string;
  regionCode: string;
  regionName: string;
  provinceName: string;
  revenueType: string;
  source: string;
  gross: number;
  share: number;
  net: number;
  target: number | null;
}

export interface ReportData {
  query: ReportQuery;
  regions: ReportRegion[];
  totals: { gross: number | null; share: number | null; net: number | null; target: number | null; achievementPercentage: number | null };
  ranking: RankedRegion[];
  /** Regions the ranking leaves out because they have no figure for the criterion. */
  unranked: number;
  months: ReportMonth[];
  missing: MissingReport[];
  /** Region-months expected in the period. */
  expected: number;
}

/** Everything a report shows, from the same read model as the screens. */
export async function loadReportData(query: ReportQuery): Promise<ReportData> {
  const range = { from: query.from, to: query.to };
  const [windows, months, missing] = await Promise.all([
    fetchRegionWindows(query, { range, previous: previousRange(range) }),
    fetchMonths(query),
    fetchMissing(query),
  ]);
  const regions = windows
    .map((region): ReportRegion => ({
      ...deriveMetrics(region, region.windows.range, region.windows.previous, query.amountBasis),
      share: toAmount(region.windows.range.share),
      net: toAmount(region.windows.range.net),
    }))
    .sort((a, b) => (a.provinceName ?? '').localeCompare(b.provinceName ?? '', 'id') || a.regionName.localeCompare(b.regionName, 'id'));
  const total = (field: 'gross' | 'share' | 'net') => sumAmounts(windows.map((region) => region.windows.range[field]));
  const ranked = rankRegions(regions, query.rankingCriterion);
  const targets = targetTotals(windows.map((region) => region.windows.range));
  return {
    query,
    regions,
    totals: {
      gross: total('gross'), share: total('share'), net: total('net'),
      target: targets.target, achievementPercentage: targets.achievementPercentage,
    },
    ranking: ranked.slice(0, RANKING_SIZE),
    unranked: regions.length - ranked.length,
    months,
    missing,
    expected: months.reduce((sum, month) => sum + month.expected, 0),
  };
}

async function fetchMonths(query: ReportQuery): Promise<ReportMonth[]> {
  const sql = new SqlParams();
  const range = [{ from: query.from, to: query.to }];
  const { rows } = await getPgPool().query<Record<string, string | number | null>>(
    `WITH months AS (SELECT generate_series(${sql.month(query.from)}, ${sql.month(query.to)}, INTERVAL '1 month')::date AS period),
          scoped AS (SELECT r.id FROM regions r WHERE ${regionConditionSql(sql, query)})
     SELECT to_char(months.period, 'YYYY-MM') AS period, SUM(m.gross_amount) AS gross, SUM(m.share_amount) AS share, SUM(m.net_amount) AS net,
            SUM(t.target) AS target, COUNT(m.region_id)::int AS reported, COUNT(*)::int AS expected
       FROM months CROSS JOIN scoped
       LEFT JOIN ${monthlyRevenueSql(sql, query, range)} m ON m.region_id = scoped.id AND m.period = months.period
       LEFT JOIN ${monthlyTargetSql(sql, query, range)} t ON t.region_id = scoped.id AND t.period = months.period
      GROUP BY months.period ORDER BY months.period`,
    sql.values,
  );
  return rows.map((row) => ({
    period: String(row.period),
    gross: toAmount(row.gross),
    share: toAmount(row.share),
    net: toAmount(row.net),
    target: toAmount(row.target),
    reported: Number(row.reported),
    expected: Number(row.expected),
  }));
}

async function fetchMissing(query: ReportQuery): Promise<MissingReport[]> {
  const sql = new SqlParams();
  const { rows } = await getPgPool().query<MissingReport>(
    `SELECT to_char(months.period, 'YYYY-MM') AS period, r.code_bps AS "regionCode", r.name AS "regionName", COALESCE(p.name, '') AS "provinceName"
       FROM regions r
       LEFT JOIN regions p ON p.id = r.parent_id
      CROSS JOIN (SELECT generate_series(${sql.month(query.from)}, ${sql.month(query.to)}, INTERVAL '1 month')::date AS period) months
       LEFT JOIN ${monthlyRevenueSql(sql, query, [{ from: query.from, to: query.to }])} m ON m.region_id = r.id AND m.period = months.period
      WHERE m.region_id IS NULL AND ${regionConditionSql(sql, query)}
      ORDER BY months.period, p.name, r.name`,
    sql.values,
  );
  return rows;
}

const PAYMENT_BATCH = 2_000;

/** The payments behind the report, in batches so that long exports stay small in memory. */
export async function* iteratePayments(query: ReportQuery): AsyncGenerator<ReportPayment> {
  for (let offset = 0; ; offset += PAYMENT_BATCH) {
    const sql = new SqlParams();
    const conditions = [`f.period BETWEEN ${sql.month(query.from)} AND ${sql.month(query.to)}`, regionConditionSql(sql, query)];
    const visible = query.publishedOnly ? 'public_' : '';
    if (query.publishedOnly) conditions.push('f.public_gross_amount IS NOT NULL');
    if (query.revenueTypes?.length) conditions.push(`f.revenue_type = ANY(${sql.add(query.revenueTypes)}::text[])`);
    const { rows } = await getPgPool().query<Record<string, string | null>>(
      `SELECT to_char(f.period, 'YYYY-MM') AS period, r.code_bps, r.name AS region_name, COALESCE(prov.name, '') AS province_name,
              type.name AS revenue_type, f.source, f.${visible}gross_amount AS gross_amount, f.${visible}share_amount AS share_amount,
              f.${visible}net_amount AS net_amount, t.target AS target_amount
         FROM payment_facts f
         LEFT JOIN revenue_targets t ON t.region_id = f.region_id AND t.period = f.period AND t.revenue_type = f.revenue_type
         JOIN regions r ON r.id = f.region_id
         LEFT JOIN regions prov ON prov.id = r.parent_id
         JOIN revenue_types type ON type.code = f.revenue_type
        WHERE ${conditions.join(' AND ')}
        ORDER BY f.period, r.code_bps, type.sort_order, f.source, f.payment_id
        LIMIT ${PAYMENT_BATCH} OFFSET ${offset}`,
      sql.values,
    );
    for (const row of rows) {
      yield {
        period: String(row.period),
        regionCode: String(row.code_bps),
        regionName: String(row.region_name),
        provinceName: String(row.province_name),
        revenueType: String(row.revenue_type),
        source: String(row.source),
        gross: toAmount(row.gross_amount)!,
        share: toAmount(row.share_amount)!,
        net: toAmount(row.net_amount)!,
        target: toAmount(row.target_amount),
      };
    }
    if (rows.length < PAYMENT_BATCH) return;
  }
}
