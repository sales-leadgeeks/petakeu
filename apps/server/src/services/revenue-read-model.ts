import { createHash } from 'node:crypto';

import { getPgPool } from '../db/postgres';
import { invalidateCaches } from '../db/redis';
import { logger } from '../utils/logger';
import { percentChange, percentOf, subtractAmounts, sumAmounts, toAmount } from '../utils/money';

import { recordMvRefresh } from './freshness-service';

import type { AmountBasis, RankingCriterion } from '../types/revenue';

/**
 * Every endpoint, report and alert reads revenue through this module, so equal
 * filters give equal totals everywhere. What the amounts mean is defined once,
 * in the `payment_facts` view (migration 021).
 *
 * A region without a report has no amounts here: `null`, never 0.
 */
export interface RevenueFilter {
  /** Only data whose upload was published (what anonymous visitors may see). */
  publishedOnly?: boolean;
  /** Empty or absent means every type. */
  revenueTypes?: readonly string[];
  provinceIds?: readonly string[];
  /** Kabupaten/kota, or provinces standing for all of theirs. */
  regionIds?: readonly string[];
  /** The only regions the caller may see, on top of whatever they ask for. Absent: no limit. */
  scope?: readonly string[];
}

export interface PeriodRange {
  /** YYYY-MM, inclusive. */
  from: string;
  to: string;
}

/** Collects positional parameters while SQL is assembled. */
export class SqlParams {
  readonly values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }

  month(period: string): string {
    return `${this.add(`${period}-01`)}::date`;
  }
}

/** Subquery with one row per region, month and type that has a report. */
export function typedRevenueSql(params: SqlParams, filter: RevenueFilter, ranges: readonly PeriodRange[]): string {
  const conditions = [
    `(${ranges.map((range) => `mv.period BETWEEN ${params.month(range.from)} AND ${params.month(range.to)}`).join(' OR ')})`,
  ];
  if (filter.revenueTypes?.length) conditions.push(`mv.revenue_type = ANY(${params.add(filter.revenueTypes)}::text[])`);
  // While a correction awaits publication, visitors keep seeing the figure published before it.
  const column = filter.publishedOnly ? 'public_' : '';
  if (filter.publishedOnly) conditions.push('mv.public_gross_amount IS NOT NULL');
  return `(
    SELECT mv.region_id, mv.period, mv.revenue_type, mv.is_published, mv.${column}gross_amount AS gross_amount,
           mv.${column}share_amount AS share_amount, mv.${column}net_amount AS net_amount
      FROM mv_payments_with_cut mv
     WHERE ${conditions.join(' AND ')})`;
}

/** Subquery with one row per region and month that has a report. */
export function monthlyRevenueSql(params: SqlParams, filter: RevenueFilter, ranges: readonly PeriodRange[]): string {
  return `(
    SELECT v.region_id, v.period,
           SUM(v.gross_amount) AS gross_amount, SUM(v.share_amount) AS share_amount, SUM(v.net_amount) AS net_amount,
           BOOL_AND(v.is_published) AS is_published, STRING_AGG(v.revenue_type, ',' ORDER BY v.revenue_type) AS types
      FROM ${typedRevenueSql(params, filter, ranges)} v
     GROUP BY v.region_id, v.period)`;
}

/**
 * Subquery with one row per region and month that has a target. `targeted_gross`
 * is the revenue of just the types the target was set for: PKB revenue is not
 * progress towards a BPHTB target.
 */
export function monthlyTargetSql(params: SqlParams, filter: RevenueFilter, ranges: readonly PeriodRange[]): string {
  const types = filter.revenueTypes?.length ? ` AND t.revenue_type = ANY(${params.add(filter.revenueTypes)}::text[])` : '';
  return `(
    SELECT t.region_id, t.period, SUM(t.target) AS target, SUM(v.gross_amount) AS targeted_gross
      FROM (SELECT region_id, period, revenue_type, ${filter.publishedOnly ? 'public_target' : 'target'} AS target FROM target_facts) t
      LEFT JOIN ${typedRevenueSql(params, filter, ranges)} v USING (region_id, period, revenue_type)
     WHERE t.target IS NOT NULL AND (${ranges.map((range) => `t.period BETWEEN ${params.month(range.from)} AND ${params.month(range.to)}`).join(' OR ')})${types}
     GROUP BY t.region_id, t.period)`;
}

/** Conditions on `regions r` for the kabupaten/kota a filter covers. */
export function regionConditionSql(params: SqlParams, filter: RevenueFilter): string {
  const conditions = ['r.level = 2'];
  if (filter.provinceIds?.length) conditions.push(`r.parent_id = ANY(${params.add(filter.provinceIds)}::uuid[])`);
  if (filter.regionIds) {
    const ids = `${params.add(filter.regionIds)}::uuid[]`;
    conditions.push(`(r.id = ANY(${ids}) OR r.parent_id = ANY(${ids}))`);
  }
  if (filter.scope) conditions.push(`r.id = ANY(${params.add(filter.scope)}::uuid[])`);
  return conditions.join(' AND ');
}

export interface WindowAmounts {
  gross: string | null;
  share: string | null;
  net: string | null;
  target: string | null;
  /** The part of gross that the target is about: the same months and types. */
  targetedGross: string | null;
  /** Months with a report; 0 means the region did not report in this window. */
  reportedMonths: number;
  /** False when any month in the window is not published yet; null without a report. */
  isPublished: boolean | null;
  /** Which months, counted from the start of the window, have a report of which types. Two windows can be compared when this is equal. */
  coverage: string | null;
}

export interface RegionWindows<Name extends string> {
  regionId: string;
  regionCode: string;
  regionName: string;
  provinceId: string | null;
  provinceName: string | null;
  windows: Record<Name, WindowAmounts>;
}

/** Amounts and targets of every kabupaten/kota in the filter, summed over named periods. */
export async function fetchRegionWindows<Name extends string>(
  filter: RevenueFilter,
  windows: Record<Name, PeriodRange>,
): Promise<RegionWindows<Name>[]> {
  const params = new SqlParams();
  const names = Object.keys(windows) as Name[];
  const ranges = names.map((name) => windows[name]);
  const inWindow = (column: string, range: PeriodRange) =>
    `FILTER (WHERE ${column} BETWEEN ${params.month(range.from)} AND ${params.month(range.to)})`;

  const sums = names
    .map((name, index) => `
        SUM(m.gross_amount) ${inWindow('m.period', windows[name])} AS gross_${index},
        SUM(m.share_amount) ${inWindow('m.period', windows[name])} AS share_${index},
        SUM(m.net_amount) ${inWindow('m.period', windows[name])} AS net_${index},
        COUNT(*) ${inWindow('m.period', windows[name])}::int AS months_${index},
        BOOL_AND(m.is_published) ${inWindow('m.period', windows[name])} AS published_${index},
        STRING_AGG((EXTRACT(YEAR FROM AGE(m.period, ${params.month(windows[name].from)})) * 12 + EXTRACT(MONTH FROM AGE(m.period, ${params.month(windows[name].from)})))::int || ':' || m.types, ' ' ORDER BY m.period) ${inWindow('m.period', windows[name])} AS coverage_${index}`)
    .join(',');
  const targetSums = names
    .map((name, index) => `
        SUM(t.target) ${inWindow('t.period', windows[name])} AS target_${index},
        SUM(t.targeted_gross) ${inWindow('t.period', windows[name])} AS targeted_${index}`)
    .join(',');

  const { rows } = await getPgPool().query<Record<string, unknown>>(
    `WITH revenue AS (SELECT m.region_id, ${sums} FROM ${monthlyRevenueSql(params, filter, ranges)} m GROUP BY m.region_id),
          targets AS (SELECT t.region_id, ${targetSums} FROM ${monthlyTargetSql(params, filter, ranges)} t GROUP BY t.region_id)
     SELECT r.id::text AS region_id, r.code_bps, r.name AS region_name, p.id::text AS province_id, p.name AS province_name,
            revenue.*, targets.*, r.id::text AS region_id
       FROM regions r
       LEFT JOIN regions p ON p.id = r.parent_id
       LEFT JOIN revenue ON revenue.region_id = r.id
       LEFT JOIN targets ON targets.region_id = r.id
      WHERE ${regionConditionSql(params, filter)}
      ORDER BY r.name, r.code_bps`,
    params.values,
  );

  return rows.map((row) => ({
    regionId: String(row.region_id),
    regionCode: String(row.code_bps),
    regionName: String(row.region_name),
    provinceId: (row.province_id as string | null) ?? null,
    provinceName: (row.province_name as string | null) ?? null,
    windows: Object.fromEntries(
      names.map((name, index): [Name, WindowAmounts] => [
        name,
        {
          gross: (row[`gross_${index}`] as string | null) ?? null,
          share: (row[`share_${index}`] as string | null) ?? null,
          net: (row[`net_${index}`] as string | null) ?? null,
          target: (row[`target_${index}`] as string | null) ?? null,
          targetedGross: (row[`targeted_${index}`] as string | null) ?? null,
          reportedMonths: Number(row[`months_${index}`] ?? 0),
          isPublished: (row[`published_${index}`] as boolean | null) ?? null,
          coverage: (row[`coverage_${index}`] as string | null) ?? null,
        },
      ]),
    ) as Record<Name, WindowAmounts>,
  }));
}

export interface RegionSeries {
  regionId: string;
  regionName: string;
  provinceId: string | null;
  provinceName: string | null;
  /** By month; a month without a report is not there. */
  months: Map<string, Record<AmountBasis, string> & { types: string }>;
}

/** Month by month, for whatever looks at a course rather than at totals. */
export async function fetchRegionSeries(filter: RevenueFilter, ranges: readonly PeriodRange[]): Promise<RegionSeries[]> {
  const params = new SqlParams();
  const { rows } = await getPgPool().query<Omit<RegionSeries, 'months'> & Record<AmountBasis, string> & { period: string | null; types: string }>(
    `SELECT r.id::text AS "regionId", r.name AS "regionName", p.id::text AS "provinceId", p.name AS "provinceName",
            to_char(m.period, 'YYYY-MM') AS period, m.gross_amount AS gross, m.share_amount AS share, m.net_amount AS net, m.types
       FROM regions r
       LEFT JOIN regions p ON p.id = r.parent_id
       LEFT JOIN ${monthlyRevenueSql(params, filter, ranges)} m ON m.region_id = r.id
      WHERE ${regionConditionSql(params, filter)}
      ORDER BY r.name, r.code_bps, m.period`,
    params.values,
  );
  const series = new Map<string, RegionSeries>();
  for (const { period, gross, share, net, types, ...region } of rows) {
    const entry = series.get(region.regionId) ?? { ...region, months: new Map() };
    if (period) entry.months.set(period, { gross, share, net, types });
    series.set(region.regionId, entry);
  }
  return [...series.values()];
}

export interface RegionMetrics {
  regionId: string;
  regionCode: string;
  regionName: string;
  provinceId: string | null;
  provinceName: string | null;
  /** In the requested basis; null when the region did not report. */
  actual: number | null;
  gross: number | null;
  target: number | null;
  /** Gross revenue of the months and types that have a target; what the target figures below compare. */
  targetedGross: number | null;
  previousActual: number | null;
  reportedMonths: number;
  averageMonthly: number | null;
  achievementPercentage: number | null;
  /** Null also when the two periods do not cover the same months and types. */
  growthPercentage: number | null;
  variance: number | null;
  surplus: number | null;
  deficit: number | null;
}

export function deriveMetrics(
  region: RegionWindows<never> | RegionWindows<string>,
  current: WindowAmounts,
  previous: WindowAmounts | undefined,
  basis: AmountBasis,
): RegionMetrics {
  const actual = toAmount(current[basis]);
  const gross = toAmount(current.gross);
  const target = toAmount(current.target);
  const targetedGross = toAmount(current.targetedGross);
  const previousActual = previous ? toAmount(previous[basis]) : null;
  const variance = subtractAmounts(current.targetedGross, current.target);
  return {
    regionId: region.regionId,
    regionCode: region.regionCode,
    regionName: region.regionName,
    provinceId: region.provinceId,
    provinceName: region.provinceName,
    actual,
    gross,
    target,
    targetedGross,
    previousActual,
    reportedMonths: current.reportedMonths,
    averageMonthly: actual === null ? null : Number((actual / current.reportedMonths).toFixed(2)),
    achievementPercentage: percentOf(targetedGross, target),
    growthPercentage: current.coverage === previous?.coverage ? percentChange(actual, previousActual) : null,
    variance,
    surplus: variance === null ? null : Math.max(variance, 0),
    deficit: variance === null ? null : Math.min(variance, 0),
  };
}

/**
 * Group result against its targets. Only revenue that has a target counts, or
 * the rest would inflate the percentage; a target nobody has reported against
 * yet still counts.
 */
export function targetTotals(regions: readonly WindowAmounts[]): {
  gross: number | null;
  target: number | null;
  variance: number | null;
  achievementPercentage: number | null;
} {
  const gross = sumAmounts(regions.map((amounts) => amounts.targetedGross));
  const target = sumAmounts(regions.map((amounts) => amounts.target));
  return { gross, target, variance: subtractAmounts(gross, target), achievementPercentage: percentOf(gross, target) };
}

export function rankingValue(metrics: RegionMetrics, criterion: RankingCriterion): number | null {
  switch (criterion) {
    case 'average_monthly':
      return metrics.averageMonthly;
    case 'target_achievement':
      return metrics.achievementPercentage;
    case 'growth':
      return metrics.growthPercentage;
    // Regions on the other side of their target do not belong in these lists.
    case 'surplus':
      return metrics.surplus ? metrics.surplus : null;
    case 'deficit':
      return metrics.deficit ? metrics.deficit : null;
    case 'total':
    default:
      return metrics.actual;
  }
}

export type RankedRegion<T extends RegionMetrics = RegionMetrics> = T & { rank: number; rankingValue: number };

/**
 * Orders regions by a criterion. Regions for which it cannot be computed (no
 * report, no target, no earlier figure) are left out rather than ranked as zero.
 */
export function rankRegions<T extends RegionMetrics>(
  regions: readonly T[],
  criterion: RankingCriterion,
  options: { worstFirst?: boolean; limit?: number } = {},
): RankedRegion<T>[] {
  // The largest deficit is the most negative number.
  const ascending = (criterion === 'deficit') !== Boolean(options.worstFirst);
  return regions
    .flatMap((region) => {
      const value = rankingValue(region, criterion);
      return value === null ? [] : [{ ...region, rankingValue: value }];
    })
    .sort((left, right) =>
      (ascending ? left.rankingValue - right.rankingValue : right.rankingValue - left.rankingValue) ||
      left.regionName.localeCompare(right.regionName, 'id'))
    // Equal values share a rank, as in "1, 2, 2, 4".
    .map((region, _index, sorted) => ({ ...region, rank: sorted.findIndex((other) => other.rankingValue === region.rankingValue) + 1 }))
    .slice(0, options.limit);
}

/** Cache-key part that keeps differently filtered results apart. */
export function filterKey(filter: RevenueFilter): string {
  const list = (values?: readonly string[]) => (values ? [...values].sort().join(',') || 'none' : 'all');
  return [
    filter.publishedOnly ? 'published' : 'confirmed',
    list(filter.revenueTypes?.length ? filter.revenueTypes : undefined),
    list(filter.provinceIds?.length ? filter.provinceIds : undefined),
    list(filter.regionIds),
    // Never shared between people who may see different regions.
    filter.scope ? createHash('sha256').update([...filter.scope].sort().join(',')).digest('hex') : 'everywhere',
  ].join(':');
}

/**
 * Call after any change to payments or to what is published. The view is
 * refreshed before the caches are dropped, so no reader can cache old figures.
 */
export async function refreshRevenue(): Promise<boolean> {
  let refreshed = true;
  try {
    // Read before: what is published by now is surely in the refreshed figures.
    const { rows } = await getPgPool().query<{ id: string }>("SELECT id::text FROM approval_workflows WHERE status = 'published' AND figures_visible_at IS NULL");
    await getPgPool().query('SELECT refresh_mv_payments_with_cut()');
    if (rows.length > 0) await getPgPool().query('UPDATE approval_workflows SET figures_visible_at = NOW() WHERE id = ANY($1::uuid[])', [rows.map((row) => row.id)]);
    await recordMvRefresh();
  } catch (error) {
    refreshed = false;
    logger.error({ err: error }, '[revenue] Refresh failed; the next scheduled refresh retries');
  }
  await invalidateCaches();
  return refreshed;
}
