export type AmountBasis = 'gross' | 'share' | 'net';

export type RankingCriterion = 'total' | 'average_monthly' | 'target_achievement' | 'growth' | 'surplus' | 'deficit';

export interface RevenueType {
  code: string;
  name: string;
}

/** Rows without a stated type; every payment from before revenue types existed. */
export const DEFAULT_REVENUE_TYPE = 'setoran';
