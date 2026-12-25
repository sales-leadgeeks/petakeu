/** Same month a year earlier, the month before, or the quarter so far against the same part of the quarter before. */
export type ComparisonMode = "yoy" | "mom" | "qoq";

export interface ComparisonWindows {
  current: { from: string; to: string };
  previous: { from: string; to: string };
}

/** Why there is no percentage. */
export type ComparisonReason = "not_reported" | "no_previous" | "previous_zero" | "different_months" | "different_regions" | "different_types";

export interface Comparison {
  current: number | null;
  previous: number | null;
  percentage: number | null;
  reason: ComparisonReason | null;
  /** How many regions reported on one side only, or other revenue types. */
  differing?: number;
}

/** An amount far from what the region usually reports. */
export interface Anomaly {
  score: number;
  direction: "high" | "low";
  amount: number;
  /** Median of the earlier months, and the middle half of them. */
  usual: number;
  usualLow: number;
  usualHigh: number;
  months: number;
}
