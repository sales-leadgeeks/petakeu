import { getPgPool } from '../db/postgres';
import { getCached } from '../db/redis';
import { percentOf, sumAmounts, toAmount } from '../utils/money';
import { addMonths, listMonths } from '../utils/period';

import { SqlParams, filterKey, regionConditionSql, typedRevenueSql, type RevenueFilter } from './revenue-read-model';

import type { Forecast, RegionForecast } from '../types/forecast';

/**
 * Where a region will stand at the end of the year. Taxes come in seasons, so
 * the year so far is not simply extended: it is divided by the part of a year
 * that this region usually has by this month. The range comes from its best and
 * worst year and from how far the same method was off in earlier years.
 */

const HISTORY_YEARS = 3;
/** One year gives a pattern, but nothing to test it on. */
const MIN_YEARS = 2;
const CACHE_SECONDS = 300;

type MonthlyAmounts = ReadonlyMap<string, string>;

const yearOf = (period: string) => Number(period.slice(0, 4));
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const months = (year: number, count = 12) => listMonths(`${year}-01`, addMonths(`${year}-01`, count - 1));
/** Null when a month is missing: a gap is not a zero. */
const totalOf = (amounts: MonthlyAmounts, periods: readonly string[]) => (periods.every((period) => amounts.has(period)) ? sumAmounts(periods.map((period) => amounts.get(period))) : null);

export type Projection = Pick<RegionForecast, 'toDate' | 'projected' | 'low' | 'high' | 'usualShare' | 'years' | 'error' | 'reason' | 'missing'>;

export function project(amounts: MonthlyAmounts, period: string): Projection {
  const [year, count] = [yearOf(period), Number(period.slice(5))];
  const soFar = months(year, count);
  const nothing: Projection = { toDate: sumAmounts(soFar.map((month) => amounts.get(month))), projected: null, low: null, high: null, usualShare: null, years: [], error: null, reason: null };
  const missing = soFar.filter((month) => !amounts.has(month));
  if (missing.length > 0) return { ...nothing, reason: 'missing_months', missing };
  const toDate = nothing.toDate!;

  const history = Array.from({ length: HISTORY_YEARS }, (_, back) => year - HISTORY_YEARS + back).flatMap((past) => {
    const total = totalOf(amounts, months(past));
    return total === null || total <= 0 ? [] : [{ year: past, total, share: totalOf(amounts, months(past, count))! / total }];
  });
  if (history.length < MIN_YEARS) return { ...nothing, reason: 'short_history' };
  const shares = history.map((past) => past.share);
  // Nothing by this month in some year: the year so far then says nothing about the rest.
  if (Math.min(...shares) <= 0) return { ...nothing, reason: 'no_pattern' };

  const share = mean(shares);
  const projected = toDate / share;
  // Each year is projected from the ones before it, as it would have been at the time.
  const errors = history.slice(1).map((past, index) => {
    const estimate = (past.share * past.total) / mean(shares.slice(0, index + 1));
    return Math.abs(estimate - past.total) / past.total;
  });
  const error = mean(errors);
  const round = (value: number) => Math.round(value);
  return {
    toDate, projected: round(projected), usualShare: Number((share * 100).toFixed(1)), years: history.map((past) => past.year), error: Number((error * 100).toFixed(1)), reason: null,
    // What is there already cannot be lost again.
    low: Math.max(toDate, round(Math.min(toDate / Math.max(...shares), projected * (1 - error)))),
    high: round(Math.max(toDate / Math.min(...shares), projected * (1 + error))),
  };
}

interface ForecastRow {
  region_id: string;
  region_name: string;
  province_id: string | null;
  province_name: string | null;
  /** Of the types with a target in every month of the year. */
  target: string | null;
  has_target: boolean;
  period: string | null;
  gross: string | null;
  /** Every type with a target has reported for this month. */
  complete: boolean | null;
}

async function queryForecast(period: string, filter: RevenueFilter): Promise<ForecastRow[]> {
  const params = new SqlParams();
  const year = { from: `${yearOf(period)}-01`, to: `${yearOf(period)}-12` };
  const types = filter.revenueTypes?.length ? ` AND revenue_type = ANY(${params.add(filter.revenueTypes)}::text[])` : '';
  const { rows } = await getPgPool().query<ForecastRow>(
    `WITH typed AS (
       SELECT region_id, revenue_type, SUM(target) AS target, COUNT(*) = 12 AS whole_year
         FROM target_facts WHERE target IS NOT NULL AND period BETWEEN ${params.month(year.from)} AND ${params.month(year.to)}${types}
        GROUP BY region_id, revenue_type),
     targets AS (SELECT region_id, SUM(target) FILTER (WHERE whole_year) AS target FROM typed GROUP BY region_id),
     revenue AS (
       SELECT v.region_id, v.period, SUM(v.gross_amount) AS gross,
              -- Without one of them the month would count as if that type had brought in nothing.
              COUNT(*) = (SELECT COUNT(*) FROM typed t WHERE t.region_id = v.region_id AND t.whole_year) AS complete
         FROM ${typedRevenueSql(params, filter, [{ from: `${yearOf(period) - HISTORY_YEARS}-01`, to: period }])} v
         JOIN typed USING (region_id, revenue_type) WHERE typed.whole_year GROUP BY v.region_id, v.period)
     SELECT r.id::text AS region_id, r.name AS region_name, p.id::text AS province_id, p.name AS province_name,
            targets.target, targets.region_id IS NOT NULL AS has_target, to_char(revenue.period, 'YYYY-MM') AS period, revenue.gross, revenue.complete
       FROM regions r
       LEFT JOIN regions p ON p.id = r.parent_id
       LEFT JOIN targets ON targets.region_id = r.id
       LEFT JOIN revenue ON revenue.region_id = r.id
      WHERE ${regionConditionSql(params, filter)}
      ORDER BY r.name, r.code_bps, revenue.period`,
    params.values,
  );
  return rows;
}

const NONE = { toDate: null, projected: null, low: null, high: null, achievement: null, usualShare: null, years: [], error: null };

export async function getForecast(period: string, filter: RevenueFilter = {}): Promise<Forecast> {
  return getCached<Forecast>(`analytics:forecast:${period}:${filterKey(filter)}`, async () => {
    const byRegion = new Map<string, { row: ForecastRow; amounts: Map<string, string>; soFar: string[] }>();
    let withoutTarget = 0;
    for (const row of await queryForecast(period, filter)) {
      if (!row.has_target) {
        withoutTarget += 1;
        continue;
      }
      const entry = byRegion.get(row.region_id) ?? { row, amounts: new Map<string, string>(), soFar: [] };
      if (row.period && row.gross !== null) {
        if (row.complete) entry.amounts.set(row.period, row.gross);
        if (yearOf(row.period) === yearOf(period)) entry.soFar.push(row.gross);
      }
      byRegion.set(row.region_id, entry);
    }
    const regions = [...byRegion.values()].map(({ row, amounts, soFar }): RegionForecast => {
      const region = { regionId: row.region_id, regionName: row.region_name, provinceId: row.province_id, provinceName: row.province_name, target: toAmount(row.target) };
      if (region.target === null || region.target <= 0) return { ...region, ...NONE, reason: 'incomplete_target' };
      const projection = project(amounts, period);
      const share = (value: number | null) => percentOf(value, region.target)!;
      return {
        ...region, ...projection,
        // Also what came in for months that are not complete.
        toDate: sumAmounts(soFar),
        achievement: projection.projected === null ? null : { projected: share(projection.projected), low: share(projection.low), high: share(projection.high) },
      };
    });
    const projected = regions.filter((region) => region.projected !== null);
    const [sum, target] = [sumAmounts(projected.map((region) => region.projected)), sumAmounts(projected.map((region) => region.target))];
    return { period, regions, withoutTarget, total: sum === null || target === null ? null : { regions: projected.length, projected: sum, target, achievementPercentage: percentOf(sum, target) } };
  }, { ttl: CACHE_SECONDS });
}
