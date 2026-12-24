import { getCached, invalidateCacheByPrefix } from '../db/redis';
import { addMonths, previousRange } from '../utils/period';

import { deriveMetrics, fetchRegionWindows, filterKey, rankRegions, type RevenueFilter } from './revenue-read-model';

export interface RankingItem {
  regionId: string;
  regionName: string;
  /** Registered target; null when none was set. */
  target: number | null;
  realization: number;
  percentage: number | null;
  /** Change against the same month a year earlier; null without that figure. */
  yoy: number | null;
  rank: number;
}

export interface SurplusDeficitItem {
  regionId: string;
  regionName: string;
  /** January up to the period; null when nothing was reported. */
  ytd: number | null;
  ytdTarget: number | null;
  surplus: number | null;
  deficit: number | null;
}

/** Reporting regions by gross revenue. Regions without a report are not ranked. */
export async function getRanking(period: string, top: number, filter: RevenueFilter = {}): Promise<RankingItem[]> {
  return getCached<RankingItem[]>(`fiscal:ranking:${period}:${top}:${filterKey(filter)}`, async () => {
    const lastYear = addMonths(period, -12);
    const regions = await fetchRegionWindows(filter, {
      current: { from: period, to: period },
      lastYear: { from: lastYear, to: lastYear },
    });
    return rankRegions(
      regions.map((region) => deriveMetrics(region, region.windows.current, region.windows.lastYear, 'gross')),
      'total',
      { limit: top },
    ).map((region) => ({
      regionId: region.regionId,
      regionName: region.regionName,
      target: region.target,
      realization: region.rankingValue,
      percentage: region.achievementPercentage,
      yoy: region.growthPercentage,
      rank: region.rank,
    }));
  });
}

/** Year-to-date revenue against the year-to-date target; regions without either have no surplus or deficit. */
export async function getSurplusDeficit(period: string, filter: RevenueFilter = {}): Promise<SurplusDeficitItem[]> {
  return getCached<SurplusDeficitItem[]>(`fiscal:surplusdeficit:${period}:${filterKey(filter)}`, async () => {
    const range = { from: `${period.slice(0, 4)}-01`, to: period };
    const regions = await fetchRegionWindows(filter, { ytd: range, previous: previousRange(range) });
    return regions
      .map((region) => deriveMetrics(region, region.windows.ytd, region.windows.previous, 'gross'))
      .sort((left, right) => (right.gross ?? -1) - (left.gross ?? -1) || left.regionName.localeCompare(right.regionName, 'id'))
      .map((region) => ({
        regionId: region.regionId,
        regionName: region.regionName,
        ytd: region.gross,
        ytdTarget: region.target,
        surplus: region.surplus,
        deficit: region.deficit === null ? null : Math.abs(region.deficit),
      }));
  });
}

/** Ranking item as served to the public role: rupiah fields removed. */
export type PublicRankingItem = Omit<RankingItem, 'target' | 'realization'>;

/** Surplus/deficit item as served to the public role: rupiah fields removed. */
export type PublicSurplusDeficitItem = Pick<SurplusDeficitItem, 'regionId' | 'regionName'>;

export function redactRankingForPublic(items: RankingItem[]): PublicRankingItem[] {
  return items.map(({ regionId, regionName, percentage, yoy, rank }) => ({ regionId, regionName, percentage, yoy, rank }));
}

export function redactSurplusDeficitForPublic(items: SurplusDeficitItem[]): PublicSurplusDeficitItem[] {
  return items.map(({ regionId, regionName }) => ({ regionId, regionName }));
}

export async function invalidateFiscalCache(): Promise<void> {
  await invalidateCacheByPrefix('fiscal');
}

export const fiscalService = {
  getRanking,
  getSurplusDeficit,
  invalidateFiscalCache,
  redactRankingForPublic,
  redactSurplusDeficitForPublic,
};
