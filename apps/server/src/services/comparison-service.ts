import { percentChange, sumAmounts } from '../utils/money';
import { addMonths, listMonths } from '../utils/period';

import type { PeriodRange, RegionSeries } from './revenue-read-model';
import type { Comparison, ComparisonMode, ComparisonWindows } from '../types/comparison';
import type { AmountBasis } from '../types/revenue';

/**
 * Compares a month with an earlier one, or the quarter so far with the same part
 * of the quarter before. A percentage is given only when both sides cover the
 * same regions, months and revenue types: otherwise it would show who reported what, not what was collected.
 */

export function comparisonWindows(period: string, mode: ComparisonMode): ComparisonWindows {
  const quarterStart = addMonths(period, -((Number(period.slice(5)) - 1) % 3));
  const current: PeriodRange = { from: mode === 'qoq' ? quarterStart : period, to: period };
  const distance = { yoy: -12, mom: -1, qoq: -3 }[mode];
  return { current, previous: { from: addMonths(current.from, distance), to: addMonths(current.to, distance) } };
}

/** `series` with one region, or all regions of a group. */
export function compare(series: readonly RegionSeries[], { current, previous }: ComparisonWindows, basis: AmountBasis): Comparison {
  const reported = (range: PeriodRange) => {
    const months = listMonths(range.from, range.to);
    return series.flatMap((region) => months.flatMap((month, offset) => {
      const amounts = region.months.get(month);
      return amounts ? [{ regionId: region.regionId, offset, types: amounts.types, amount: amounts[basis] }] : [];
    }));
  };
  const [now, before] = [reported(current), reported(previous)];
  const [currentTotal, previousTotal] = [now, before].map((cells) => sumAmounts(cells.map((cell) => cell.amount)));
  const refuse = (reason: Comparison['reason'], differing?: number): Comparison =>
    ({ current: currentTotal, previous: previousTotal, percentage: null, reason, ...(differing === undefined ? {} : { differing }) });

  if (now.length === 0) return refuse('not_reported');
  if (before.length === 0) return refuse('no_previous');
  const keys = (cells: typeof now) => new Map(cells.map((cell) => [`${cell.regionId}:${cell.offset}`, cell]));
  const [a, b] = [keys(now), keys(before)];
  const differing = new Set([...[...a].filter(([key]) => !b.has(key)), ...[...b].filter(([key]) => !a.has(key))].map(([, { regionId }]) => regionId));
  if (differing.size > 0) return refuse(series.length === 1 ? 'different_months' : 'different_regions', differing.size);
  const otherTypes = new Set([...a].filter(([key, cell]) => b.get(key)?.types !== cell.types).map(([, { regionId }]) => regionId));
  if (otherTypes.size > 0) return refuse('different_types', otherTypes.size);
  if (previousTotal === 0) return refuse('previous_zero');
  return { current: currentTotal, previous: previousTotal, percentage: percentChange(currentTotal, previousTotal), reason: null };
}
