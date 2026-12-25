import { formatPeriod } from "../components/analytics/analytics-utils";

import { formatCurrencyCompact, formatNumber } from "./format";

import type { Anomaly, Comparison, ComparisonMode, ComparisonWindows } from "../types/comparison";

export const COMPARISON_MODES: readonly ComparisonMode[] = ["yoy", "mom", "qoq"];
export const COMPARISON_LABELS: Record<ComparisonMode, { short: string; long: string }> = {
  yoy: { short: "YoY", long: "Tahun lalu (YoY)" },
  mom: { short: "MoM", long: "Bulan lalu (MoM)" },
  qoq: { short: "QoQ", long: "Kuartal lalu (QoQ)" }
};
export const parseComparisonMode = (raw: string | null): ComparisonMode | null => COMPARISON_MODES.find((mode) => mode === raw) ?? null;

const span = ({ from, to }: { from: string; to: string }) => (from === to ? formatPeriod(from) : `${formatPeriod(from)} – ${formatPeriod(to)}`);
/** "Apr 2026 – Mei 2026 dibanding Jan 2026 – Feb 2026" */
export const describeWindows = ({ current, previous }: ComparisonWindows): string => `${span(current)} dibanding ${span(previous)}`;

/** Why there is no percentage, in words. */
export function comparisonGap({ reason, differing }: Comparison): string | null {
  switch (reason) {
    case "not_reported":
      return "Belum lapor pada periode ini";
    case "no_previous":
      return "Tidak ada laporan pada periode pembanding";
    case "previous_zero":
      return "Nilai pembanding nol";
    case "different_months":
      return "Bulan yang dilaporkan berbeda";
    case "different_regions":
      return `${formatNumber(differing ?? 0)} wilayah hanya melapor di salah satu periode`;
    case "different_types":
      return differing && differing > 1 ? `Jenis penerimaan yang dilaporkan berbeda di ${formatNumber(differing)} wilayah` : "Jenis penerimaan yang dilaporkan berbeda";
    default:
      return null;
  }
}

/** A flag in plain words: how much, compared with what. */
export function describeAnomaly({ direction, amount, usual, usualLow, usualHigh, months }: Anomaly): string {
  const range = usualLow === usualHigh ? "" : `, umumnya ${formatCurrencyCompact(usualLow)} sampai ${formatCurrencyCompact(usualHigh)}`;
  return `${formatCurrencyCompact(amount)} jauh di ${direction === "high" ? "atas" : "bawah"} kebiasaan. Dalam ${months} bulan sebelumnya nilai tengahnya ${formatCurrencyCompact(usual)}${range}.`;
}
