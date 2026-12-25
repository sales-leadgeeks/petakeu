import { PassThrough } from "node:stream";

import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getPgPool } from "../db/postgres";
import { loadReportData, type ReportQuery } from "../reports/report-data";
import { writeExcelReport } from "../reports/report-excel";
import { writePdfReport } from "../reports/report-pdf";
import { layoutOfType } from "../reports/report-layout";
import { analyticsService } from "../services/analytics-service";
import { approveWorkflow, publishWorkflow, reviewWorkflow, submitUpload } from "../services/approval-service";
import { defisitwatchService } from "../services/defisitwatch-service";
import { fiscalService } from "../services/fiscal-service";
import { geoService } from "../services/geo-service";
import { rankfinService } from "../services/rankfin-service";
import { regionService } from "../services/region-service";
import { fetchRegionSeries, fetchRegionWindows } from "../services/revenue-read-model";
import { closeIntegrationClients, probeIntegrationInfrastructure, type IntegrationGate } from "../test-utils/integration";
import { admin, confirmSeen, importRows, operator, regionId, resetRevenue, stageFile, stagedRows, workbook } from "../test-utils/revenue-fixtures";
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
  await writeExcelReport(await loadReportData(query), layoutOfType("full"), stream);
  const buffer = Buffer.concat(chunks);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  return { buffer, workbook };
}

async function publish(uploadId: string) {
  await submitUpload(uploadId, { ...operator, role: "operator" });
  await reviewWorkflow(uploadId, { ...admin, role: "admin" });
  await approveWorkflow(uploadId, { ...admin, role: "admin" });
  await publishWorkflow(uploadId, { ...admin, role: "admin" });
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
      const matrix = await analyticsService.getReportingMatrix(params);
      const cells = matrix.regions.flatMap((region) => region.months);
      expect(overview.kpis, `${name}: missing reports`).toMatchObject({ reportsMissing: matrix.summary.missing, reportsDelayed: matrix.summary.delayed, reportsPending: matrix.summary.pending });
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
    expect(property(magelang)).toMatchObject({ reported: true, value: 0, classIndex: -1 });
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
    // Merauke has no target and Kudus has none for PKB, so that revenue must not improve the
    // percentage. Denpasar did not report, so its target still counts: 3.5000000008 / 5.15 billion.
    expect(overview.targetVsActual).toMatchObject({ totalActual: 3_500_000_000.8, totalTarget: 5_150_000_000, achievementPercentage: 67.96 });
    expect(overview.yearToDate).toEqual({ from: "2026-01", to: PERIOD, totalActual: 3_500_000_000.8, totalTarget: 5_150_000_000, achievementPercentage: 67.96 });
    expect(report.totals.achievementPercentage).toBe(67.96);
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
    await confirmSeen(uploadId);
    // Not even the link to the original upload moves, so nothing published is withdrawn.
    expect((await getPgPool().query("SELECT * FROM payments ORDER BY id")).rows).toEqual(before.rows);
  });

  it("write a PDF with the same data", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    await writePdfReport(await loadReportData(reportQuery()), layoutOfType("full"), stream);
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

  it("keep the last published figure visible while a correction awaits publication", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const makassar = await regionId("7371");
    const visible = async () => {
      const { rows } = await getPgPool().query("SELECT public_gross_amount::float8 AS seen, gross_amount::float8 AS current FROM mv_payments_with_cut WHERE region_id = $1", [makassar]);
      return rows[0];
    };
    const file = (gross: number) => [HEADER, ["7371", "Kota Makassar", PERIOD, "", gross, "", "", "PAD"]];

    await publish(await importRows(file(100)));
    await importRows(file(101));
    const last = await importRows(file(102));
    expect(await visible()).toEqual({ seen: 100, current: 102 });
    const publicMap = await geoService.buildChoropleth(PERIOD, { publicMode: true, filter: { publishedOnly: true } });
    expect(publicMap.features.find((feature) => feature.id === makassar)!.properties.reported).toBe(true);

    await publish(last);
    expect(await visible()).toEqual({ seen: 102, current: 102 });

    // Publishing a file whose figure a later draft already replaced still counts.
    const replaced = await importRows(file(103));
    const draft = await importRows(file(104));
    await publish(replaced);
    expect(await visible()).toEqual({ seen: 103, current: 104 });
    await publish(draft);
    expect(await visible()).toEqual({ seen: 104, current: 104 });
  });

  it("stay visible when a correction is saved while they are being published", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const file = (gross: number, target: number) => [HEADER, ["7371", "Kota Makassar", PERIOD, "", gross, "", target, "PAD"]];
    const first = await importRows(file(100, 900));
    const actors = [{ ...operator, role: "operator" as const }, { ...admin, role: "admin" as const }] as const;
    await submitUpload(first, actors[0]);
    await reviewWorkflow(first, actors[1]);
    await approveWorkflow(first, actors[1]);
    const correction = await stageFile(await workbook(file(250, 950)));

    // Stops the publication just before it is complete, and lets the correction try to overtake it.
    const gatekeeper = await getPgPool().connect();
    await gatekeeper.query("BEGIN; LOCK TABLE approval_workflow_events IN EXCLUSIVE MODE");
    const publication = publishWorkflow(first, actors[1]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const saving = confirmSeen(correction).then(() => "saved", (error: { statusCode?: number }) => error.statusCode);
    await Promise.race([saving, new Promise((resolve) => setTimeout(resolve, 800))]);
    await gatekeeper.query("COMMIT");
    gatekeeper.release();
    await publication;
    // The file it was checked against has changed meanwhile, so the operator may have to look again.
    if ((await saving) !== "saved") await confirmSeen(correction);

    const { rows } = await getPgPool().query("SELECT p.public_gross_amount::float8 AS gross, p.gross_amount::float8 AS current, t.public_target::float8 AS target FROM payment_facts p JOIN target_facts t USING (region_id)");
    expect(rows).toEqual([{ gross: 100, current: 250, target: 900 }]);
  });

  it("are not published into a month that is locked, whichever month of the file it is", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const upload = await importRows([HEADER, ...["2026-01", "2026-02"].map((period) => ["7371", "Kota Makassar", period, "", 100, "", "", "PAD"])]);
    const reviewer = { ...admin, role: "admin" as const };
    await submitUpload(upload, { ...operator, role: "operator" });
    await reviewWorkflow(upload, reviewer);
    await approveWorkflow(upload, reviewer);
    await getPgPool().query("INSERT INTO fiscal_period_locks(period, locked_by, reason) VALUES ('2026-02-01', 'it-admin', 'uji')");
    await expect(publishWorkflow(upload, reviewer)).rejects.toMatchObject({ statusCode: 409 });
    await getPgPool().query("DELETE FROM fiscal_period_locks");
    await expect(publishWorkflow(upload, reviewer)).resolves.toMatchObject({ status: "published" });
  });

  it("do not go back when an older file is published after a newer one", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const file = (gross: number, target: number) => [HEADER, ["7371", "Kota Makassar", PERIOD, "", gross, "", target, "PAD"]];
    const older = await importRows(file(100, 1000));
    const newer = await importRows(file(200, 2000));
    await importRows(file(300, 3000));
    await publish(newer);
    await publish(older);
    const { rows } = await getPgPool().query("SELECT p.public_gross_amount::float8 AS gross, t.public_target::float8 AS target FROM payment_facts p JOIN target_facts t USING (region_id)");
    expect(rows).toEqual([{ gross: 200, target: 2000 }]);
  });

  it("hold back uploaded targets from visitors until they are published", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const file = (target: number) => [HEADER, ["7371", "Kota Makassar", PERIOD, "", 100, "", target, "PAD"]];
    const seenByVisitors = async () => (await fiscalService.getRanking(PERIOD, 5, { publishedOnly: true }))[0]?.percentage;
    await publish(await importRows(file(200)));
    expect(await seenByVisitors()).toBe(50);
    // Only the target changes, so no payment is rewritten; it still needs approval.
    const correction = await importRows(file(400));
    expect((await fiscalService.getRanking(PERIOD, 5))[0].percentage).toBe(25);
    expect(await seenByVisitors()).toBe(50);
    await publish(correction);
    expect(await seenByVisitors()).toBe(25);
  });

  it("compare targets only with revenue of the same month and type", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    await importRows([
      HEADER,
      ["7371", "Kota Makassar", "2026-01", "PKB", 90, "", 100, "PAD"],
      ["7371", "Kota Makassar", "2026-01", "BPHTB", 200, "", "", "PAD"],
      ["7371", "Kota Makassar", "2026-02", "PKB", 90, "", "", "PAD"]
    ]);
    const makassar = await regionId("7371");
    const overview = await analyticsService.getOverview(overviewParams({ period: "2026-02", from: "2026-01", to: "2026-02" }));
    expect(overview.yearToDate).toMatchObject({ totalActual: 90, totalTarget: 100, achievementPercentage: 90 });
    expect((await analyticsService.getRankings({ ...overviewParams({ from: "2026-01", to: "2026-02" }), limit: 10 })).rankings[0]).toMatchObject({
      grossAmount: 380, targetedGross: 90, target: 100, variance: -10, achievementPercentage: 90
    });
    expect((await fiscalService.getSurplusDeficit("2026-02")).find((item) => item.regionId === makassar)).toMatchObject({ ytd: 380, surplus: 0, deficit: 10 });
    expect((await fiscalService.getRanking("2026-01", 5))[0]).toMatchObject({ realization: 290, percentage: 90 });
  });

  it("are the same whether all types were added up beforehand or are named one by one", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    await publish((await importRows([
      HEADER,
      ["3319", "Kab. Kudus", PERIOD, "PKB", 100.1, "", 50, "PAD"], ["3319", "Kab. Kudus", PERIOD, "BPHTB", 30.2, "", "", "PAD"], ["3319", "Kab. Kudus", "2026-01", "PKB", 7, "", "", "PAD"],
      ["3371", "Kota Magelang", PERIOD, "PBB-P2", 0, "", 10, "PAD"], ["3578", "Kota Surabaya", PERIOD, "PKB", 5, "", "", "PAD"]
    ])));
    // Not published: a correction with another target, a new type, a region that is new, and a target without revenue.
    await importRows([
      HEADER,
      ["3319", "Kab. Kudus", PERIOD, "PKB", 120.3, "", 70, "PAD"], ["3319", "Kab. Kudus", PERIOD, "PBB-P2", 9, "", 4, "PAD"],
      ["3320", "Kab. Jepara", PERIOD, "PKB", 10, "", 20, "PAD"], ["3372", "Kota Surakarta", PERIOD, "PKB", "", "", 33, "PAD"]
    ]);
    const { rows: types } = await getPgPool().query<{ code: string }>("SELECT code FROM revenue_types");
    const each = types.map(({ code }) => code);
    const windows = { month: { from: PERIOD, to: PERIOD }, quarter: { from: "2026-01", to: PERIOD }, before: { from: "2025-10", to: "2025-12" } };
    for (const publishedOnly of [false, true]) {
      const [together, apart] = await Promise.all([{ publishedOnly }, { publishedOnly, revenueTypes: each }].map(async (filter) => ({
        windows: await fetchRegionWindows(filter, windows), series: await fetchRegionSeries(filter, [windows.quarter]),
        overview: (({ filters: _filters, ...rest }) => rest)(await analyticsService.getOverview({ ...overviewParams({ from: "2026-01" }), ...filter, revenueTypes: filter.revenueTypes ?? [] }))
      })));
      expect(together, publishedOnly ? "published" : "all").toEqual(apart);
      const kudus = together.windows.find((region) => region.regionCode === "3319")!.windows;
      expect(kudus.month).toMatchObject(publishedOnly ? { gross: "130.30", target: "50.00", targetedGross: "100.10" } : { gross: "159.50", target: "74.00", targetedGross: "129.30", isPublished: false });
      expect(kudus.quarter.reportedMonths).toBe(2);
    }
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

  it("stay visible when an upload from before the approval workflow is submitted after all", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    const uploadId = await importRows([HEADER, ["3319", "Kab. Kudus", PERIOD, "PKB", 1000, "", "", "PAD"]]);
    await getPgPool().query("DELETE FROM approval_workflows");
    await submitUpload(uploadId, { ...operator, role: "operator" });
    const [all] = await fetchRegionWindows({ regionIds: [await regionId("3319")] }, { month: { from: PERIOD, to: PERIOD } });
    const [visitors] = await fetchRegionWindows({ regionIds: [await regionId("3319")], publishedOnly: true }, { month: { from: PERIOD, to: PERIOD } });
    expect([all.windows.month.isPublished, visitors.windows.month.gross]).toEqual([false, "1000.00"]);
  });
});
