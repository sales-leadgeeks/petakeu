import { getCached, invalidateCacheByPrefix } from '../db/redis';
import { addMonths } from '../utils/period';

import { deriveMetrics, fetchRegionWindows, filterKey, rankRegions, type RevenueFilter } from './revenue-read-model';

export interface LeagueItem {
  regionId: string;
  regionName: string;
  score: number;
  tier: 'gold' | 'silver' | 'bronze';
  rank: number;
  badges: string[];
}

const LEAGUE_MONTHS = 3;

/** Regions scored on the last three months. Those without any report in that time are not scored. */
export async function getLeague(period: string, filter: RevenueFilter = {}): Promise<LeagueItem[]> {
  return getCached<LeagueItem[]>(`rankfin:league:${period}:${filterKey(filter)}`, async () => {
    const regions = await fetchRegionWindows(filter, { quarter: { from: addMonths(period, 1 - LEAGUE_MONTHS), to: period } });
    const ranked = rankRegions(
      regions.map((region) => deriveMetrics(region, region.windows.quarter, undefined, 'gross')),
      'total',
    );
    const best = ranked[0]?.rankingValue ?? 0;

    return ranked.map((region, index) => {
      const score = best > 0 ? Math.round((region.rankingValue / best) * 1000) : 0;
      const badges: string[] = [];
      if (region.reportedMonths >= LEAGUE_MONTHS) badges.push('Konsisten');
      if (index === 0) badges.push('Terbaik Nasional');
      if (score >= 900) badges.push('Top Performer');
      return {
        regionId: region.regionId,
        regionName: region.regionName,
        score,
        tier: index < ranked.length * 0.1 ? 'gold' : index < ranked.length * 0.3 ? 'silver' : 'bronze',
        rank: region.rank,
        badges,
      };
    });
  });
}

export async function invalidateRankfinCache(): Promise<void> {
  await invalidateCacheByPrefix('rankfin');
}

export const rankfinService = { getLeague, invalidateRankfinCache };
