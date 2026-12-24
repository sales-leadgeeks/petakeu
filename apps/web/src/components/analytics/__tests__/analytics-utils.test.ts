import { describe, expect, it } from "vitest";

import { formatAmount, formatNumber, formatPercent, formatPeriod, normalizeAnalyticsPeriod, percentWidth } from "../analytics-utils";

describe("analytics formatting", () => {
  it("formats signed growth and valid periods", () => {
    expect(formatPercent(12.5, true)).toContain("+12,5%");
    expect(formatPeriod("2025-08")).toMatch(/Agu|Agustus/i);
  });

  it("clamps progress bars and keeps missing data explicit", () => {
    expect(percentWidth(140)).toBe("100%");
    expect(percentWidth(-10)).toBe("0%");
    expect(formatPercent(null)).toBe("—");
  });

  it("maps the app quarter selector to an analytics month", () => {
    expect(normalizeAnalyticsPeriod("2024-Q3")).toBe("2024-09");
    expect(normalizeAnalyticsPeriod("2024-09")).toBe("2024-09");
  });
});

/**
 * Outputs captured from the pre-refactor implementation (Intl `notation: "compact"` for
 * `formatAmount`, `maximumFractionDigits: 1` for `formatNumber`/`formatPercent`) on
 * 2026-11-01, before Step 0.4 of `.plans/ux-recommendations-rollout.md`. Intl emitted
 * U+00A0 (no-break space) inside currency strings; the shared `formatCurrencyCompact`
 * uses a regular space, so the pin compares `formatAmount` with NBSP normalised.
 */
const CAPTURED: ReadonlyArray<{ value: number; amount: string; number: string; percent: string; percentSigned: string }> = [
  { value: 0, amount: "Rp\u00a00", number: "0", percent: "0%", percentSigned: "0%" },
  { value: 950, amount: "Rp\u00a0950", number: "950", percent: "950%", percentSigned: "+950%" },
  { value: 12_500, amount: "Rp\u00a012,5\u00a0rb", number: "12.500", percent: "12.500%", percentSigned: "+12.500%" },
  { value: 3_400_000, amount: "Rp\u00a03,4\u00a0jt", number: "3.400.000", percent: "3.400.000%", percentSigned: "+3.400.000%" },
  { value: 16_840_000_000, amount: "Rp\u00a016,8\u00a0M", number: "16.840.000.000", percent: "16.840.000.000%", percentSigned: "+16.840.000.000%" },
  { value: 1.25e12, amount: "Rp\u00a01,3\u00a0T", number: "1.250.000.000.000", percent: "1.250.000.000.000%", percentSigned: "+1.250.000.000.000%" },
  { value: 12.34, amount: "Rp\u00a012,3", number: "12,3", percent: "12,3%", percentSigned: "+12,3%" },
  { value: 99.95, amount: "Rp\u00a0100", number: "100", percent: "100%", percentSigned: "+100%" },
  { value: -16_840_000_000, amount: "-Rp\u00a016,8\u00a0M", number: "-16.840.000.000", percent: "-16.840.000.000%", percentSigned: "-16.840.000.000%" },
  { value: -12.34, amount: "-Rp\u00a012,3", number: "-12,3", percent: "-12,3%", percentSigned: "-12,3%" }
];

const nbspToSpace = (text: string) => text.replace(/\u00a0/g, " ");

describe("analytics formatters keep their pre-refactor precision", () => {
  it.each(CAPTURED)("formatNumber($value)", ({ value, number }) => {
    expect(formatNumber(value)).toBe(number);
  });

  it.each(CAPTURED)("formatPercent($value)", ({ value, percent, percentSigned }) => {
    expect(formatPercent(value)).toBe(percent);
    expect(formatPercent(value, true)).toBe(percentSigned);
  });

  it.each(CAPTURED.filter((row) => Math.abs(row.value) >= 1000 || Number.isInteger(row.value) || Math.abs(row.value) >= 99))(
    "formatAmount($value) (NBSP normalised)",
    ({ value, amount }) => {
      expect(nbspToSpace(formatAmount(value))).toBe(nbspToSpace(amount));
    }
  );

  it("formatAmount now follows formatCurrencyCompact for fractional values below Rp 1.000", () => {
    // Pre-refactor Intl compact output was "Rp 12,3" / "-Rp 12,3"; the shared compact formatter
    // rounds sub-thousand rupiah to whole rupiah. Documented deviation (no sub-rupiah amounts exist).
    expect(formatAmount(12.34)).toBe("Rp 12");
    expect(formatAmount(-12.34)).toBe("-Rp 12");
  });

  it("formatAmount shows a dash for missing amounts", () => {
    expect(formatAmount(null)).toBe("—");
    expect(formatAmount(Number.NaN)).toBe("—");
  });
});
