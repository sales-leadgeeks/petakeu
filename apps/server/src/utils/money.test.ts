import { describe, expect, it } from "vitest";

import { fromSen, percentChange, percentOf, subtractAmounts, sumAmounts, toSen } from "./money";
import { addMonths, currentPeriod, listMonths, monthCount, previousRange } from "./period";

describe("money", () => {
  it("adds sen exactly where floating point does not", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sumAmounts(["0.10", "0.20"])).toBe(0.3);
    expect(sumAmounts(Array.from({ length: 514 }, () => "12345678901.37"))).toBe(6345678955304.18);
  });
  it("keeps 'nothing reported' apart from zero", () => {
    expect(sumAmounts([null, undefined])).toBeNull();
    expect(sumAmounts([null, "0"])).toBe(0);
    expect(subtractAmounts("5", null)).toBeNull();
  });
  it("rounds half up, also below zero, and refuses text that is not an amount", () => {
    expect([toSen("1.005"), toSen("-1.005"), toSen("7"), toSen("0.004")]).toEqual([101n, -101n, 700n, 0n]);
    expect(fromSen(-5n)).toBe(-0.05);
    expect(() => toSen("NaN")).toThrow();
  });
  it("has no percentage without a base", () => {
    expect([percentOf(1, 0), percentOf(null, 5), percentChange(5, 0), percentChange(150, 100)]).toEqual([null, null, null, 50]);
  });
});

describe("periods", () => {
  it("shift across years in both directions", () => {
    expect([addMonths("2026-01", -1), addMonths("2025-12", 1), addMonths("2026-03", -27)]).toEqual(["2025-12", "2026-01", "2023-12"]);
    expect(monthCount("2025-11", "2026-02")).toBe(4);
    expect(listMonths("2025-12", "2026-01")).toEqual(["2025-12", "2026-01"]);
    expect(previousRange({ from: "2026-01", to: "2026-03" })).toEqual({ from: "2025-10", to: "2025-12" });
  });
  it("follow the calendar in Jakarta, seven hours ahead of UTC", () => {
    expect(currentPeriod(new Date("2026-01-31T16:59:59Z"))).toBe("2026-01");
    expect(currentPeriod(new Date("2026-01-31T17:00:00Z"))).toBe("2026-02");
  });
});
