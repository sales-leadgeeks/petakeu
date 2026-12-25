import { getPgPool } from '../db/postgres';
import { getCached } from '../db/redis';
import { AppError } from '../utils/app-error';
import { toAmount } from '../utils/money';
import { addMonths, listMonths } from '../utils/period';

import { deriveMetrics, fetchRegionWindows, filterKey, type RevenueFilter, type WindowAmounts } from './revenue-read-model';

export type RiskCategory = 'red' | 'orange' | 'green' | 'unreported';

export interface WatchlistItem {
  regionId: string;
  regionName: string;
  /** Null for a region that did not report: missing data is not a risk score. */
  irf: number | null;
  category: RiskCategory;
  topReason: string;
}

export interface RegionDetail {
  regionId: string;
  regionName: string;
  irf: number | null;
  category: RiskCategory;
  reasons: string[];
  /** The last six months up to the period; null where the region did not report. */
  history: {
    periods: string[];
    target: Array<number | null>;
    realization: Array<number | null>;
  };
}

const HISTORY_MONTHS = 6;

function computeIrf(
  currentAmount: number | null,
  averageAmount: number | null,
  monthCount: number
): { irf: number | null; category: RiskCategory; reasons: string[] } {
  if (currentAmount === null) {
    return { irf: null, category: 'unreported', reasons: ['Belum lapor pada periode ini'] };
  }
  const reasons: string[] = [];
  let irf = 0;

  if (currentAmount === 0) {
    irf += 60;
    reasons.push('Melaporkan Rp 0 pada periode ini');
  } else if (averageAmount && currentAmount < averageAmount * 0.5) {
    irf += 40;
    reasons.push('Setoran turun >50% dibanding rata-rata');
  } else if (averageAmount && currentAmount < averageAmount * 0.8) {
    irf += 20;
    reasons.push('Setoran turun >20% dibanding rata-rata');
  }

  if (monthCount < 2) {
    irf += 20;
    reasons.push('Riwayat setoran tidak konsisten');
  }

  return { irf, category: irf >= 50 ? 'red' : irf >= 25 ? 'orange' : 'green', reasons };
}

function historyWindow(period: string) {
  return { from: addMonths(period, -HISTORY_MONTHS), to: addMonths(period, -1) };
}

/** Every kabupaten/kota: scored ones first, highest risk first, then those that did not report. */
export async function getWatchlist(period: string, filter: RevenueFilter = {}): Promise<WatchlistItem[]> {
  return getCached<WatchlistItem[]>(`defisitwatch:watchlist:${period}:${filterKey(filter)}`, async () => {
    const regions = await fetchRegionWindows(filter, { current: { from: period, to: period }, history: historyWindow(period) });
    return regions
      .map((region): WatchlistItem => {
        const history = deriveMetrics(region, region.windows.history, undefined, 'gross');
        const { irf, category, reasons } = computeIrf(toAmount(region.windows.current.gross), history.averageMonthly, history.reportedMonths);
        return { regionId: region.regionId, regionName: region.regionName, irf, category, topReason: reasons[0] ?? 'Normal' };
      })
      .sort((left, right) => (right.irf ?? -1) - (left.irf ?? -1) || left.regionName.localeCompare(right.regionName, 'id'));
  });
}

export async function getRegionDetail(regionId: string, period: string, filter: RevenueFilter = {}): Promise<RegionDetail> {
  return getCached<RegionDetail>(`defisitwatch:detail:${regionId}:${period}:${filterKey(filter)}`, async () => {
    const periods = listMonths(addMonths(period, 1 - HISTORY_MONTHS), period);
    const [region] = await fetchRegionWindows({ ...filter, regionIds: [regionId] }, {
      history: historyWindow(period),
      ...Object.fromEntries(periods.map((month) => [month, { from: month, to: month }])),
    });
    // Asked about a province, the first of its kabupaten/kota would answer in its name.
    if (!region || region.regionId !== regionId) {
      throw new AppError('Kabupaten atau kota tidak ditemukan', 404);
    }
    const history = deriveMetrics(region, region.windows.history, undefined, 'gross');
    const windows = region.windows as Record<string, WindowAmounts>;
    return {
      regionId,
      regionName: region.regionName,
      ...computeIrf(toAmount(windows[period].gross), history.averageMonthly, history.reportedMonths),
      history: {
        periods,
        target: periods.map((month) => toAmount(windows[month].target)),
        realization: periods.map((month) => toAmount(windows[month].gross)),
      },
    };
  });
}

export interface RecentAlert {
  id: string;
  regionId: string;
  regionName: string;
  /** YYYY-MM */
  period: string;
  category: 'red' | 'orange';
  irf: number;
  reasons: string[];
  createdAt: string;
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

/** Alert events recorded by the IRF evaluator, newest first (not cached: it must reflect new rows). */
export async function listRecentAlerts(params: { since?: Date; limit?: number; scope?: readonly string[] } = {}): Promise<RecentAlert[]> {
  const limit = Math.min(Math.max(Math.trunc(params.limit ?? 50), 1), 200);
  const { rows } = await getPgPool().query(
    `SELECT e.id::text AS id, e.region_id::text AS region_id, r.name AS region_name,
            to_char(e.period, 'YYYY-MM') AS period, e.category, e.irf, e.reasons, e.created_at
       FROM fiscal_alert_events e
       JOIN regions r ON r.id = e.region_id
      WHERE ($1::timestamptz IS NULL OR e.created_at > $1::timestamptz) AND ($3::uuid[] IS NULL OR e.region_id = ANY($3))
      ORDER BY e.created_at DESC, e.id
      LIMIT $2`,
    [params.since ? params.since.toISOString() : null, limit, params.scope ?? null]
  );
  return rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    regionId: String(row.region_id),
    regionName: String(row.region_name),
    period: String(row.period),
    category: row.category === 'red' ? 'red' : 'orange',
    irf: Number(row.irf),
    reasons: Array.isArray(row.reasons) ? row.reasons.map(String) : [],
    createdAt: toIsoString(row.created_at),
  }));
}

export const defisitwatchService = { getWatchlist, getRegionDetail, listRecentAlerts };
