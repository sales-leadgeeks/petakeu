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

export const HISTORY_MONTHS = 6;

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

export const defisitwatchService = { getWatchlist, getRegionDetail };
