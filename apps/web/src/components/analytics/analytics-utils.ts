import { formatCurrency, formatCurrencyCompact, formatNumber as formatNumberBase } from "../../lib/format";

import type { AnalyticsOverview } from "../../types/analytics";

export function formatAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return formatCurrencyCompact(value, { digits: 1 });
}

/** Table variant of `formatAmount`: full rupiah ("Rp 16.840.000"). */
export function formatAmountFull(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return formatCurrency(value);
}

export function formatNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return formatNumberBase(value, { digits: 1 });
}

export function formatPercent(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const prefix = signed && value > 0 ? "+" : "";
  return `${prefix}${formatNumberBase(value, { digits: 1 })}%`;
}

export function formatPeriod(period: string | null | undefined): string {
  if (!period) return "Periode tidak tersedia";
  const match = /^(\d{4})-(\d{2})/.exec(period);
  if (!match) return period;

  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  if (Number.isNaN(date.getTime())) return period;

  return new Intl.DateTimeFormat("id-ID", {
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  }).format(date);
}

export function normalizeAnalyticsPeriod(period: string | undefined): string | undefined {
  if (!period) return undefined;

  const quarter = /^(\d{4})-Q([1-4])$/.exec(period);
  if (!quarter) return period;

  return `${quarter[1]}-${String(Number(quarter[2]) * 3).padStart(2, "0")}`;
}

export function formatUpdatedAt(value: string | null): string {
  if (!value) return "Pembaruan terakhir tidak tersedia";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

export function percentWidth(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "0%";
  return `${Math.max(0, Math.min(100, value))}%`;
}

/** True when any month of the selected range has a report or a target. */
export function hasAnalyticsData(data: AnalyticsOverview): boolean {
  return (
    data.kpis.nationalTotal !== null ||
    data.targetVsActual.totalTarget !== null ||
    data.monthlyTrend.some((point) => point.actual !== null || point.target !== null)
  );
}

/** SVG path of the filled arc on a 0-100% semicircle (centre 50,50, radius 40). */
export function gaugeArcPath(percentage: number): string {
  const clamped = Math.max(0, Math.min(100, percentage));
  const angle = Math.PI * (1 - clamped / 100);
  const x = 50 + 40 * Math.cos(angle);
  const y = 50 - 40 * Math.sin(angle);
  return `M 10 50 A 40 40 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`;
}

/** Share of a total in percent for display ("15%", "14,8%"); null when unknown. */
export function portionOf(part: number | null | undefined, total: number | null | undefined): number | null {
  if (part === null || part === undefined || !total) return null;
  return (part / total) * 100;
}
