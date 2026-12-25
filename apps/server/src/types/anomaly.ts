/** An amount far from what the region usually reports. */
export interface Anomaly {
  /** Robust z-score: how many times the usual spread the amount lies above (or below, when negative) the median. */
  score: number;
  direction: 'high' | 'low';
  amount: number;
  /** Median of the earlier months. */
  usual: number;
  /** The middle half of them. */
  usualLow: number;
  usualHigh: number;
  /** How many earlier months it is judged by. */
  months: number;
}
