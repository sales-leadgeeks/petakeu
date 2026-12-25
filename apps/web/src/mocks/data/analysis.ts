import type { Anomaly, Comparison, ComparisonMode, ComparisonWindows } from "../../types/comparison";
import type { RegionForecast } from "../../types/forecast";

/** The server's rules for comparison, flags and projections, on whole rupiah. */

type Months = ReadonlyMap<string, number>;
type ShiftMonths = (period: string, offset: number) => string;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: number[]) => sum(values) / values.length;
const twoDigits = (value: number) => Number(value.toFixed(2));

export function comparisonWindows(period: string, mode: ComparisonMode, shift: ShiftMonths): ComparisonWindows {
  const from = mode === "qoq" ? shift(period, -((Number(period.slice(5)) - 1) % 3)) : period;
  const distance = { yoy: -12, mom: -1, qoq: -3 }[mode];
  return { current: { from, to: period }, previous: { from: shift(from, distance), to: shift(period, distance) } };
}

export function compareSeries(series: Months[], { current, previous }: ComparisonWindows, shift: ShiftMonths): Comparison {
  const cells = ({ from, to }: { from: string; to: string }) =>
    new Map(series.flatMap((months, region) => {
      const found: Array<[string, number]> = [];
      for (let month = from, index = 0; month <= to; month = shift(month, 1), index += 1) if (months.has(month)) found.push([`${region}:${index}`, months.get(month)!]);
      return found;
    }));
  const [now, before] = [cells(current), cells(previous)];
  const [a, b] = [now, before].map((found) => (found.size === 0 ? null : sum([...found.values()])));
  const refuse = (reason: Comparison["reason"], differing?: number): Comparison => ({ current: a, previous: b, percentage: null, reason, ...(differing === undefined ? {} : { differing }) });
  if (a === null) return refuse("not_reported");
  if (b === null) return refuse("no_previous");
  const differing = new Set([...[...now.keys()].filter((key) => !before.has(key)), ...[...before.keys()].filter((key) => !now.has(key))].map((key) => key.split(":")[0]));
  if (differing.size > 0) return refuse(series.length === 1 ? "different_months" : "different_regions", differing.size);
  if (b === 0) return refuse("previous_zero");
  return { current: a, previous: b, percentage: twoDigits(((a - b) / b) * 100), reason: null };
}

function quantile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const place = (sorted.length - 1) * share;
  return sorted[Math.floor(place)] + (sorted[Math.ceil(place)] - sorted[Math.floor(place)]) * (place % 1);
}

export function anomalyOf(months: Months, period: string, shift: ShiftMonths): Anomaly | null {
  const amount = months.get(period);
  const history = Array.from({ length: 12 }, (_, index) => months.get(shift(period, index - 12))).filter((value): value is number => value !== undefined);
  if (amount === undefined || history.length < 6) return null;
  const usual = quantile(history, 0.5);
  const deviations = history.map((value) => Math.abs(value - usual));
  const spread = 1.4826 * quantile(deviations, 0.5) || 1.2533 * mean(deviations);
  const score = spread === 0 ? 0 : (amount - usual) / spread;
  if (Math.abs(score) < 3.5) return null;
  return { score: Number(score.toFixed(1)), direction: score > 0 ? "high" : "low", amount, usual: Math.round(usual), usualLow: Math.round(quantile(history, 0.25)), usualHigh: Math.round(quantile(history, 0.75)), months: history.length };
}

type Projection = Omit<RegionForecast, "regionId" | "regionName" | "provinceId" | "provinceName" | "target">;

export function projectYear(months: Months, period: string, target: number | null): Projection {
  const [year, count] = [Number(period.slice(0, 4)), Number(period.slice(5))];
  const of = (value: number, size: number) => Array.from({ length: size }, (_, index) => `${value}-${String(index + 1).padStart(2, "0")}`);
  const nothing: Projection = { toDate: null, projected: null, low: null, high: null, achievement: null, usualShare: null, years: [], error: null, reason: null };
  if (!target) return { ...nothing, reason: "incomplete_target" };
  const missing = of(year, count).filter((month) => !months.has(month));
  const toDate = sum(of(year, count).map((month) => months.get(month) ?? 0));
  if (missing.length > 0) return { ...nothing, toDate, reason: "missing_months", missing };
  const history = [year - 3, year - 2, year - 1].flatMap((past) => {
    if (of(past, 12).some((month) => !months.has(month))) return [];
    const total = sum(of(past, 12).map((month) => months.get(month)!));
    return total > 0 ? [{ year: past, total, share: sum(of(past, count).map((month) => months.get(month)!)) / total }] : [];
  });
  if (history.length < 2) return { ...nothing, toDate, reason: "short_history" };
  const shares = history.map((past) => past.share);
  const projected = toDate / mean(shares);
  const error = mean(history.slice(1).map((past, index) => Math.abs((past.share * past.total) / mean(shares.slice(0, index + 1)) - past.total) / past.total));
  const low = Math.max(toDate, Math.round(Math.min(toDate / Math.max(...shares), projected * (1 - error))));
  const high = Math.round(Math.max(toDate / Math.min(...shares), projected * (1 + error)));
  const share = (value: number) => twoDigits((value / target) * 100);
  return {
    toDate, projected: Math.round(projected), low, high, achievement: { projected: share(projected), low: share(low), high: share(high) },
    usualShare: Number((mean(shares) * 100).toFixed(1)), years: history.map((past) => past.year), error: Number((error * 100).toFixed(1)), reason: null
  };
}
