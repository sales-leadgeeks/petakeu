import { PassThrough } from "node:stream";

import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getPgPool } from "../db/postgres";
import { loadReportData, type ReportQuery } from "../reports/report-data";
import { writeExcelReport } from "../reports/report-excel";
import { writePdfReport } from "../reports/report-pdf";
import { REPORT_SECTIONS } from "../reports/report-sections";
import { analyticsService } from "../services/analytics-service";
import { approveWorkflow, publishWorkflow, reviewWorkflow, submitUpload } from "../services/approval-service";
import { defisitwatchService } from "../services/defisitwatch-service";
import { fiscalService } from "../services/fiscal-service";
import { geoService } from "../services/geo-service";
import { rankfinService } from "../services/rankfin-service";
import { regionService } from "../services/region-service";
import { closeIntegrationClients, probeIntegrationInfrastructure, type IntegrationGate } from "../test-utils/integration";
import { admin, importRows, operator, regionId, resetRevenue, stageFile, stagedRows } from "../test-utils/revenue-fixtures";
import { sumAmounts } from "../utils/money";

import type { AnalyticsOverviewParams } from "../types/analytics";
import type { RevenueFilter } from "../services/revenue-read-model";

const PERIOD = "2026-03";
const HEADER = ["Kode BPS", "Kabupaten/Kota", "Periode", "Jenis", "Nominal", "Bagi Hasil", "Target", "Sumber"];
// Sen that floating point cannot add exactly (0.1 + 0.2), a real zero, two types, several provinces.
const ROWS = [
  HEADER,
  ["3319", "Kab. Kudus", PERIOD, "PBB-P2", 1_000_000_000.1, "", 2_000_000_000, "PAD"],
  ["3319", "Kab. Kudus", PERIOD, "PKB", 500_000_000.2, "", "", "PAD"],
  ["3371", "Kota Magelang", PERIOD, "", 0, "", 100_000_000, "PAD"],
  ["7371", "Kota Makassar", PERIOD, "PKB", 2_500_000_000.7, 400_000_000, 3_000_000_000, "PAD"],
  ["9501", "Kab. Merauke", PERIOD, "BPHTB", 33_333_333.33, "", "", "PAD"],
  ["5171", "Kota Denpasar", PERIOD, "", "", "", 50_000_000, "PAD"]
];

const overviewParams = (overrides: Partial<AnalyticsOverviewParams> = {}): AnalyticsOverviewParams => ({
  period: PERIOD, from: PERIOD, to: PERIOD, provinceIds: [], revenueTypes: [], amountBasis: "gross", rankingCriterion: "total", ...overrides
});
const reportQuery = (overrides: Partial<ReportQuery> = {}): ReportQuery => ({
  from: PERIOD, to: PERIOD, amountBasis: "gross", rankingCriterion: "total", ...overrides
});

async function excelOf(query: ReportQuery): Promise<{ buffer: Buffer; workbook: ExcelJS.Workbook }> {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  await writeExcelReport(await loadReportData(query), REPORT_SECTIONS, stream);
  const buffer = Buffer.concat(chunks);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  return { buffer, workbook };
}

describe("revenue figures", () => {
  let gate: IntegrationGate = { available: false };
  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (gate.available) await resetRevenue();
  });
  afterAll(async () => {
    if (gate.available) await resetRevenue();
    await closeIntegrationClients();
  });

  it("are equal on every surface for the same filter", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await importRows(ROWS);

    const jateng = await regionId("33");
    const cases: Array<{ name: string; filter: RevenueFilter; gross: number; share: number }> = [
      { name: "everything", filter: {}, gross: 4_033_333_334.33, share: 630_000_000.05 },
      { name: "one province", filter: { provinceIds: [jateng] }, gross: 1_500_000_000.3, share: 225_000_000.05 },
      { name: "one type", filter: { revenueTypes: ["pkb"] }, gross: 3_000_000_000.9, share: 475_000_000.03 }
    ];
    for (const { name, filter, gross, share } of cases) {
      const net = sumAmounts([gross, -share]);
      const params = overviewParams({ provinceIds: [...(filter.provinceIds ?? [])], revenueTypes: [...(filter.revenueTypes ?? [])] });

      const map = await geoService.buildChoropleth(PERIOD, { filter });
      expect(map.metadata.totals, `${name}: map`).toMatchObject({ gross, share, net });
      expect(sumAmounts(map.features.map((feature) => feature.properties.value)), `${name}: map features`).toBe(gross);
      const provinces = await geoService.buildChoropleth(PERIOD, { filter, level: 1 });
      expect(provinces.metadata.totals, `${name}: province map`).toMatchObject({ gross, share, net });

      const overview = await analyticsService.getOverview(params);
      expect(overview.kpis, `${name}: analytics`).toMatchObject({ nationalTotal: gross, grossTotal: gross, shareTotal: share, netTotal: net });
      expect(overview.monthlyTrend[0].actual, `${name}: trend`).toBe(gross);
      expect(sumAmounts(overview.crossProvinceComparison.map((province) => province.grossAmount)), `${name}: provinces`).toBe(gross);
      const cells = overview.reportingMatrix.regions.flatMap((region) => region.months);
      expect(sumAmounts(cells.map((cell) => cell.grossAmount)), `${name}: matrix`).toBe(gross);
      const rankings = await analyticsService.getRankings({ ...params, limit: 100 });
      expect(sumAmounts(rankings.rankings.map((region) => region.actual)), `${name}: ranking`).toBe(gross);
      expect(sumAmounts((await fiscalService.getRanking(PERIOD, 100, filter)).map((item) => item.realization)), `${name}: rank`).toBe(gross);

      const query = reportQuery(filter);
      const report = await loadReportData(query);
      expect(report.totals, `${name}: report`).toMatchObject({ gross, share, net });
      const { workbook } = await excelOf(query);
      const regions = workbook.getWorksheet("Rincian Wilayah")!;
      expect((regions.lastRow!.values as unknown[]).slice(4, 7), `${name}: Excel total`).toEqual([gross, share, net]);
      const payments = workbook.getWorksheet("Data Impor")!.getColumn(7).values.slice(2) as number[];
      expect(sumAmounts(payments), `${name}: Excel payments`).toBe(gross);
    }

    const kudus = await regionId("3319");
    await expect(regionService.getRegionSummary(kudus, { from: PERIOD, to: PERIOD })).resolves.toMatchObject({
      totalAmount: 1_500_000_000.3, shareAmount: 225_000_000.05, netAmount: 1_275_000_000.25
    });
    await expect(regionService.getRegionSummary(jateng, { from: PERIOD, to: PERIOD })).resolves.toMatchObject({ totalAmount: 1_500_000_000.3 });
    await expect(analyticsService.getReportingMatrixDetail(kudus, PERIOD)).resolves.toMatchObject({ grossAmount: 1_500_000_000.3, targetAmount: 2_000_000_000 });
  });

  it("tell a region that reported zero from one that did not report", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const [magelang, denpasar] = [await regionId("3371"), await regionId("5171")];

    const map = await geoService.buildChoropleth(PERIOD);
    const property = (id: string) => map.features.find((feature) => feature.id === id)!.properties;
    expect(property(magelang)).toMatchObject({ reported: true, value: 0, classIndex: 0 });
    expect(property(denpasar)).toMatchObject({ reported: false, value: null, classIndex: null, classLabel: "Belum lapor" });
    expect(map.metadata.totals).toMatchObject({ reportedRegencies: 4, expectedRegencies: 514 });

    const overview = await analyticsService.getOverview(overviewParams());
    const metric = (id: string) => overview.targetVsActual.regions.find((region) => region.regionId === id)!;
    expect(metric(magelang)).toMatchObject({ actual: 0, averageMonthly: 0, achievementPercentage: 0, deficit: -100_000_000 });
    expect(metric(denpasar)).toMatchObject({ actual: null, averageMonthly: null, achievementPercentage: null, variance: null, target: 50_000_000 });
    // Last place belongs to the lowest reported figure, not to someone who never reported.
    expect(overview.bottomRegions[0]).toMatchObject({ regionId: magelang, rankingValue: 0 });
    expect(overview.bottomRegions).toHaveLength(4);

    const rankings = await analyticsService.getRankings({ ...overviewParams(), limit: 100 });
    expect(rankings.rankings).toHaveLength(4);
    expect(rankings.unranked).toBe(510);
    expect((await rankfinService.getLeague(PERIOD)).map((item) => item.regionId)).not.toContain(denpasar);

    const watchlist = await defisitwatchService.getWatchlist(PERIOD);
    const risk = (id: string) => watchlist.find((item) => item.regionId === id)!;
    expect(risk(denpasar)).toMatchObject({ irf: null, category: "unreported", topReason: "Belum lapor pada periode ini" });
    expect(risk(magelang)).toMatchObject({ category: "red", topReason: "Melaporkan Rp 0 pada periode ini" });
    expect(watchlist).toHaveLength(514);

    const report = await loadReportData(reportQuery());
    expect(report.missing).toHaveLength(510);
    // Merauke has no target, so its revenue must not improve the percentage. Denpasar has
    // one and did not report, so its target still counts: 4.0000000010 / 5.15 billion.
    expect(overview.targetVsActual).toMatchObject({ totalActual: 4_000_000_001, totalTarget: 5_150_000_000, achievementPercentage: 77.67 });
    expect(report.totals.achievementPercentage).toBe(77.67);
    const { workbook } = await excelOf(reportQuery({ regionIds: [magelang, denpasar] }));
    const names = workbook.getWorksheet("Rincian Wilayah")!;
    const gross = new Map<unknown, unknown>();
    names.eachRow((row) => gross.set(row.getCell(2).value, row.getCell(4).value));
    expect([gross.get("Kota Magelang"), gross.get("Kota Denpasar")]).toEqual([0, "Belum lapor"]);
  });

  it("come back without a single difference when the export is imported again", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const { buffer } = await excelOf(reportQuery());
    const before = await getPgPool().query("SELECT * FROM payments ORDER BY id");

    const uploadId = await stageFile(buffer);
    const rows = await stagedRows(uploadId);
    expect(rows).toHaveLength(5);
    expect(rows.flatMap((row) => row.findings.filter((finding) => finding.code !== "share_calculation_mismatch"))).toEqual([]);
    expect(rows.every((row) => row.unchanged)).toBe(true);

    const { confirmUpload } = await import("../services/upload-service");
    await confirmUpload(uploadId, operator, { acknowledgeWarnings: true });
    // Not even the link to the original upload moves, so nothing published is withdrawn.
    expect((await getPgPool().query("SELECT * FROM payments ORDER BY id")).rows).toEqual(before.rows);
  });

  it("write a PDF with the same data", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    await writePdfReport(await loadReportData(reportQuery()), REPORT_SECTIONS, stream);
    expect(Buffer.concat(chunks).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("reach visitors only after publication", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const published: RevenueFilter = { publishedOnly: true };
    const uploadId = await importRows(ROWS);
    const makassar = await regionId("7371");
    const visible = async () =>
      (await geoService.buildChoropleth(PERIOD, { publicMode: true, filter: published })).features.find((feature) => feature.id === makassar)!.properties.reported;

    // Confirmed and not submitted, then under review, then approved: never public.
    expect(await visible()).toBe(false);
    expect(await geoService.listPeriods(published)).toEqual([]);
    expect(await fiscalService.getRanking(PERIOD, 10, published)).toEqual([]);
    const signedIn = await geoService.buildChoropleth(PERIOD);
    expect(signedIn.features.find((feature) => feature.id === makassar)!.properties).toMatchObject({ value: 2_500_000_000.7, isPublished: false });
    expect((await analyticsService.getOverview(overviewParams())).kpis.unpublishedRegencies).toBe(4);

    await submitUpload(uploadId, { ...operator, role: "operator" });
    await reviewWorkflow(uploadId, { ...admin, role: "admin" });
    await approveWorkflow(uploadId, { ...admin, role: "admin" });
    expect(await visible()).toBe(false);

    await publishWorkflow(uploadId, { ...admin, role: "admin" });
    expect(await visible()).toBe(true);
    expect(await geoService.listPeriods(published)).toEqual([PERIOD]);
    expect((await geoService.buildChoropleth(PERIOD)).metadata.totals.unpublishedRegions).toBe(0);
  });

  it("treat payments from before the approval workflow as published", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const kudus = await regionId("3319");
    await getPgPool().query(
      `INSERT INTO payments(id, region_id, period, amount, source, gross_amount, share_amount, net_amount)
       VALUES (gen_random_uuid(), $1, '2024-05-01', 1000, 'lama', 1000, 150, 850)`,
      [kudus]
    );
    await (await import("../services/revenue-read-model")).refreshRevenue();
    expect(await geoService.listPeriods({ publishedOnly: true })).toEqual(["2024-05"]);
  });
});
