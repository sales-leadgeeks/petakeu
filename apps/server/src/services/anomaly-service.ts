import { anomalyConfig, type AnomalyConfig } from '../config/anomaly';
import { toAmount } from '../utils/money';
import { addMonths, listMonths } from '../utils/period';

import type { PeriodRange, RegionSeries } from './revenue-read-model';
import type { Anomaly } from '../types/anomaly';
import type { AmountBasis } from '../types/revenue';

/** The months before the judged one that say what is usual. */
const HISTORY_MONTHS = 12;

/** What `findAnomaly` needs: the month and its history. */
export const anomalyRange = (period: string): PeriodRange => ({ from: addMonths(period, -HISTORY_MONTHS), to: period });

/** Between two values when the place falls between them. */
function quantile(sorted: readonly number[], share: number): number {
  const place = (sorted.length - 1) * share;
  const low = sorted[Math.floor(place)];
  return low + (sorted[Math.ceil(place)] - low) * (place - Math.floor(place));
}
const ascending = (values: readonly number[]) => [...values].sort((a, b) => a - b);

/**
 * Distance from the median in units of the usual spread. Median and MAD, unlike
 * mean and standard deviation, are not moved by the odd values that are looked
 * for. More than half equal values make the MAD zero; the mean deviation then
 * takes over. Null when every earlier value was the same.
 */
export function robustScore(value: number, history: readonly number[]): number | null {
  const median = quantile(ascending(history), 0.5);
  const deviations = ascending(history.map((past) => Math.abs(past - median)));
  const spread = 1.4826 * quantile(deviations, 0.5) || 1.2533 * (deviations.reduce((sum, deviation) => sum + deviation, 0) / deviations.length);
  return spread === 0 ? null : (value - median) / spread;
}

/** Months without a report count neither as history nor as zero. */
export function findAnomaly({ months }: Pick<RegionSeries, 'months'>, period: string, basis: AmountBasis = 'gross', { threshold, minMonths }: AnomalyConfig = anomalyConfig()): Anomaly | null {
  const amountOf = (month: string) => toAmount(months.get(month)?.[basis]);
  const amount = amountOf(period);
  const history = listMonths(addMonths(period, -HISTORY_MONTHS), addMonths(period, -1)).flatMap((month) => amountOf(month) ?? []);
  if (amount === null || history.length < minMonths) return null;
  const score = robustScore(amount, history);
  if (score === null || Math.abs(score) < threshold) return null;
  const [usualLow, usual, usualHigh] = [0.25, 0.5, 0.75].map((share) => Math.round(quantile(ascending(history), share)));
  return { score: Number(score.toFixed(1)), direction: score > 0 ? 'high' : 'low', amount, usual, usualLow, usualHigh, months: history.length };
}
