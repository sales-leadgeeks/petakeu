import { describe, expect, it } from "vitest";

import { FiscalRuleBook } from "./fiscal-rule-service";
import { RegionDirectory } from "./region-directory";
import { parseCurrency, paymentKey, validateUploadRow, validateUploadRows, type ParsedUploadRow, type UploadValidationContext } from "./upload-validation";

import type { FiscalRule } from "../types/fiscal-rule";

const rule = (id: string, rate: number, overrides: Partial<FiscalRule> = {}): FiscalRule => ({
  id, rate, revenueType: null, revenueTypeName: null, regionId: null, regionName: null, regionLevel: null, effectiveFrom: "1900-01", effectiveTo: null,
  version: 1, reason: "uji", createdBy: "uji", createdAt: "", endedBy: null, endedAt: null, endReason: null, ...overrides
});

const context = (overrides: Partial<UploadValidationContext> = {}): UploadValidationContext => ({
  directory: new RegionDirectory([
    { id: "p1", code: "33", kemendagriCode: "33", name: "Jawa Tengah", level: 1, parentId: null },
    { id: "p2", code: "35", kemendagriCode: "35", name: "Jawa Timur", level: 1, parentId: null },
    { id: "r1", code: "3301", kemendagriCode: "33.01", name: "Kabupaten Cilacap", level: 2, parentId: "p1" },
    { id: "r2", code: "3302", kemendagriCode: "33.02", name: "Kabupaten Banyumas", level: 2, parentId: "p1" }
  ]),
  rules: new FiscalRuleBook([rule("base", 0.15)]),
  revenueTypes: [{ code: "setoran", name: "Setoran" }, { code: "pbb_p2", name: "PBB-P2" }, { code: "pkb", name: "PKB" }],
  lockedPeriods: new Set(),
  existingPayments: new Map(),
  currentPeriod: "2026-06",
  ...overrides
});

const uploadRow = (overrides: Partial<ParsedUploadRow> = {}): ParsedUploadRow => ({
  rowNumber: 2, location: null, rawValues: {}, provinceRaw: "", regionRaw: "", codeBpsRaw: "3301", regionIdRaw: "", revenueTypeRaw: "",
  sourceRaw: "PAD", periodRaw: "2026-01", grossRaw: 1_000_000, shareRaw: null, netRaw: null, targetRaw: null, ...overrides
});
const codes = (row: ParsedUploadRow, ctx = context()) => validateUploadRow(ctx, row).findings.map((finding) => `${finding.severity}:${finding.code}`);

describe("parseCurrency", () => {
  it.each([
    // A number cell is a number: 1234.567 must never become 1,234,567.
    [1234.567, 1234.57], [0, 0], [1.005, 1], ["0", 0],
    ["1.234.567", 1_234_567], ["1.234", 1234], ["1.234.567,89", 1_234_567.89], ["1234567,89", 1_234_567.89], ["1234,5", 1234.5],
    ["1,234,567.89", 1_234_567.89], ["1,234,567", 1_234_567], ["1234.5", 1234.5],
    ["Rp 1.500.000", 1_500_000], ["Rp. 1.500.000,-", 1_500_000], ["Rp1.500.000,00", 1_500_000], ["IDR 2.000", 2000], ["1 500 000", 1_500_000],
    ["(1.000)", -1000], ["-Rp 1.000", -1000],
    ["seribu", null], ["#REF!", null], ["1.23.45", null], ["1.2345.678", null], ["12.34,56", null], ["", null], [null, null]
  ])("%s -> %s", (value, expected) => expect(parseCurrency(value)).toBe(expected));
});

describe("the nine validation rules of the PRD", () => {
  it.each<[string, Partial<ParsedUploadRow>, string[]]>([
    ["unknown province", { provinceRaw: "Atlantis" }, ["error:unknown_province"]],
    ["unknown kabupaten/kota", { codeBpsRaw: "", regionRaw: "Atlantis" }, ["error:unknown_region"]],
    ["wrong province", { provinceRaw: "Jawa Timur" }, ["error:province_region_mismatch"]],
    ["missing amount", { grossRaw: "-" }, ["warning:missing_amount"]],
    ["invalid number", { grossRaw: "sejuta" }, ["error:invalid_number"]],
    ["negative amount", { grossRaw: -5 }, ["error:negative_amount"]],
    ["share differs from the rule", { shareRaw: 100_000 }, ["warning:share_calculation_mismatch"]],
    ["net differs from gross minus share", { netRaw: 900_000 }, ["warning:net_calculation_mismatch"]]
  ])("%s", (_name, overrides, expected) => {
    expect(codes(uploadRow(overrides)).filter((code) => !code.includes("share_exceeds"))).toEqual(expected);
  });

  it("entry that already exists", () => {
    const stored = { source: "PAD", gross: 5, share: 1, net: 4, target: null };
    expect(codes(uploadRow(), context({ existingPayments: new Map([[paymentKey("r1", "2026-01", "setoran"), [stored]]]) }))).toEqual(["warning:duplicate_overwrite"]);
  });
});

describe("validateUploadRow", () => {
  it("computes share and net exactly", () => {
    expect(validateUploadRow(context(), uploadRow({ grossRaw: 1_000_000_000.1 }))).toMatchObject({
      shareAmount: 150_000_000.02, netAmount: 850_000_000.08, fiscalRuleId: "base", findings: []
    });
  });

  it("treats 'nihil' and 0 as a reported zero, unlike an empty cell", () => {
    expect(validateUploadRow(context(), uploadRow({ grossRaw: "NIHIL" }))).toMatchObject({ grossAmount: 0, shareAmount: 0, netAmount: 0, findings: [] });
    expect(validateUploadRow(context(), uploadRow({ grossRaw: null }))).toMatchObject({ grossAmount: null, shareAmount: null, netAmount: null });
  });

  it("tolerates rounding in the file but not real differences", () => {
    expect(codes(uploadRow({ grossRaw: 1_000_001, shareRaw: 150_000 }))).toEqual([]);
    expect(codes(uploadRow({ grossRaw: 1_000_000_000, shareRaw: 150_200_000 }))).toEqual(["warning:share_calculation_mismatch"]);
    expect(codes(uploadRow({ grossRaw: 100, shareRaw: 200 }))).toContain("error:share_exceeds_gross");
  });

  it("applies the most specific rule in force for the month", () => {
    const rules = new FiscalRuleBook([
      rule("base", 0.15),
      rule("pkb", 0.3, { revenueType: "pkb" }),
      rule("jateng", 0.1, { regionId: "p1", effectiveFrom: "2026-03" }),
      rule("cilacap-pkb", 0.05, { regionId: "r1", revenueType: "pkb", effectiveTo: "2025-12" })
    ]);
    const share = (overrides: Partial<ParsedUploadRow>) => validateUploadRow(context({ rules }), uploadRow({ grossRaw: 1000, ...overrides })).shareAmount;
    expect(share({})).toBe(150);
    expect(share({ revenueTypeRaw: "PKB" })).toBe(300);
    expect(share({ revenueTypeRaw: "PKB", periodRaw: "2025-12" })).toBe(50);
    expect(share({ periodRaw: "2026-03" })).toBe(100);
    // Place outranks type: the province rule covers every type there.
    expect(share({ revenueTypeRaw: "PKB", periodRaw: "2026-03" })).toBe(100);
  });

  it("blocks amounts no rule covers", () => {
    expect(codes(uploadRow(), context({ rules: new FiscalRuleBook([]) }))).toEqual(["error:no_fiscal_rule"]);
  });

  it("knows the revenue types and rejects others", () => {
    const type = (value: string) => validateUploadRow(context(), uploadRow({ revenueTypeRaw: value })).revenueType;
    expect([type(""), type("PBB P2"), type("pbb"), type("pkb")]).toEqual(["setoran", "pbb_p2", "pbb_p2", "pkb"]);
    expect(codes(uploadRow({ revenueTypeRaw: "Cukai" }))).toEqual(["error:unknown_revenue_type"]);
    // The old template's jenis_penerimaan column holds the source.
    expect(validateUploadRow(context(), uploadRow({ revenueTypeRaw: "PAD", sourceRaw: "PAD" }))).toMatchObject({ revenueType: "setoran", findings: [] });
  });

  it("blocks a row whose code and name point to different regions", () => {
    const result = validateUploadRow(context(), uploadRow({ codeBpsRaw: "3302", regionRaw: "Cilacap" }));
    expect(result.findings).toEqual([expect.objectContaining({ code: "code_name_mismatch", severity: "error", message: expect.stringContaining("Kabupaten Banyumas") })]);
  });

  it("blocks province rows, missing regions, bad periods, locked periods and a missing source", () => {
    expect(codes(uploadRow({ codeBpsRaw: "33" }))).toContain("error:province_level_row");
    expect(codes(uploadRow({ codeBpsRaw: "", provinceRaw: "Jawa Tengah" }))).toContain("error:province_level_row");
    expect(codes(uploadRow({ codeBpsRaw: "" }))).toContain("error:unknown_region");
    expect(codes(uploadRow({ periodRaw: "2026-13" }))).toEqual(["error:invalid_period"]);
    expect(codes(uploadRow({ sourceRaw: "" }))).toEqual(["error:missing_source"]);
    expect(codes(uploadRow(), context({ lockedPeriods: new Set(["2026-01"]) }))).toEqual(["error:locked_period"]);
    expect(codes(uploadRow({ periodRaw: "2026-07" }))).toEqual(["warning:future_period"]);
  });

  it("recognises figures that are already stored, and warns before adding a second source", () => {
    const stored = { source: "PAD", gross: 1_000_000, share: 150_000, net: 850_000, target: null };
    const ctx = context({ existingPayments: new Map([[paymentKey("r1", "2026-01", "setoran"), [stored]]]) });
    expect(validateUploadRow(ctx, uploadRow({ sourceRaw: "pad" }))).toMatchObject({ unchanged: true, source: "PAD", findings: [] });
    expect(codes(uploadRow({ sourceRaw: "Bapenda" }), ctx)).toEqual(["warning:other_source_exists"]);
    expect(codes(uploadRow({ revenueTypeRaw: "PKB" }), ctx)).toEqual([]);
  });
});

describe("validateUploadRows", () => {
  it("rejects the second row for the same region, month, type and source", () => {
    const rows = validateUploadRows(context(), [uploadRow(), uploadRow({ rowNumber: 3, codeBpsRaw: "", regionRaw: "Kab. Cilacap" }), uploadRow({ rowNumber: 4, revenueTypeRaw: "PKB" })]);
    expect(rows.map((row) => row.findings.map((finding) => finding.message))).toEqual([
      [], ["Kabupaten Cilacap periode 2026-01 sudah ada di baris 2. Hapus atau perbaiki salah satunya."], []
    ]);
  });
});
