export const COMPARISON_MODES = ['yoy', 'mom', 'qoq'] as const;
/** Same month a year earlier, the month before, or the quarter so far against the same part of the quarter before. */
export type ComparisonMode = (typeof COMPARISON_MODES)[number];

export interface ComparisonWindows {
  current: { from: string; to: string };
  previous: { from: string; to: string };
}

/** Why there is no percentage. */
export type ComparisonReason = 'not_reported' | 'no_previous' | 'previous_zero' | 'different_months' | 'different_regions' | 'different_types';

export interface Comparison {
  current: number | null;
  previous: number | null;
  percentage: number | null;
  reason: ComparisonReason | null;
  /** How many regions reported on one side only, or other revenue types. */
  differing?: number;
}
