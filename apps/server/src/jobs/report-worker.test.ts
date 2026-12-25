import { PassThrough, type Readable } from "node:stream";

import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
const storage = vi.hoisted(() => ({ storeReportObject: vi.fn() }));
const delivery = vi.hoisted(() => ({ deliverReport: vi.fn(), failReport: vi.fn(), SYSTEM_FAILURE: "Laporan gagal" }));
const loadReportData = vi.hoisted(() => vi.fn());
const iteratePayments = vi.hoisted(() => vi.fn());
const visual = vi.hoisted(() => ({ isVisualReportConfigured: vi.fn(() => false), renderVisualReport: vi.fn() }));
vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query, connect: async () => ({ query, release: vi.fn() }) }) }));
vi.mock("../services/report-delivery-service", () => delivery);
vi.mock("../services/storage-service", () => storage);
vi.mock("../services/visual-report", () => visual);
vi.mock("../reports/report-data", async (original) => ({ ...(await original<object>()), loadReportData, iteratePayments }));

import { layoutOfType } from "../reports/report-layout";
import { readLogo } from "../reports/report-logo";
import { writePdfReport } from "../reports/report-pdf";

import { generateReport } from "./report-worker";

import type { ReportData } from "../reports/report-data";
import type { ReportJobData } from "../types/report";
import type { Job } from "bullmq";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const region = {
  regionId: "r1", regionCode: "3319", regionName: "Kabupaten Kudus", provinceId: "p1", provinceName: "Jawa Tengah", actual: 100, gross: 100, share: 15, net: 85,
  target: null, targetedGross: null, previousActual: null, reportedMonths: 1, averageMonthly: 100, achievementPercentage: null, growthPercentage: null, variance: null, surplus: null, deficit: null
};
const data: ReportData = {
  query: { from: "2026-01", to: "2026-01", amountBasis: "gross", rankingCriterion: "total" },
  regions: [region],
  totals: { gross: 100, share: 15, net: 85, target: null, achievementPercentage: null },
  ranking: [{ ...region, rank: 1, rankingValue: 100 }],
  unranked: 0,
  months: [{ period: "2026-01", gross: 100, share: 15, net: 85, target: null, reported: 1, expected: 2 }],
  missing: [{ period: "2026-01", regionCode: "3320", regionName: "Kabupaten Jepara", provinceName: "Jawa Tengah" }],
  expected: 2
};
const row = { id: "job-1", requested_by: null, schedule_id: null, from: "2026-01", to: "2026-01", format: "excel", region_ids: ["r1"], province_ids: [], revenue_types: [],
  ranking_criterion: "total", amount_basis: "gross", report_type: "full", branding: null, template_id: null };
/** The last of three attempts, unless said otherwise. */
const job = (attemptsMade = 2) => ({ data: { jobId: "job-1" }, attemptsMade, opts: { attempts: 3 } }) as unknown as Job<ReportJobData>;
const update = (text: string) => query.mock.calls.find(([sql]) => String(sql).includes(text));

async function drain(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe("generateReport", () => {
  let stored: Buffer;
  beforeEach(() => {
    vi.clearAllMocks();
    query.mockImplementation(async (sql: string) => ({ rows: sql.includes("RETURNING id::text") ? [row] : [], rowCount: 1 }));
    loadReportData.mockResolvedValue(data);
    iteratePayments.mockImplementation(async function* () { /* no payments */ });
    storage.storeReportObject.mockImplementation(async (_key: string, stream: Readable) => {
      stored = await drain(stream);
    });
  });

  it.each([["excel", "PK", "job-1.xlsx"], ["pdf", "%PDF", "job-1.pdf"]] as const)("streams a %s file to storage and stores its key figures", async (format, magic, key) => {
    query.mockImplementation(async (sql: string) => ({ rows: sql.includes("RETURNING id::text") ? [{ ...row, format }] : [], rowCount: 1 }));
    await generateReport(job());
    expect(stored.subarray(0, magic.length).toString()).toBe(magic);
    expect(storage.storeReportObject.mock.calls[0][0]).toBe(key);
    const summary = JSON.parse(update("status = 'completed'")![1][2]);
    expect(summary).toEqual({ ...data.totals, regions: 1, missingData: { expected: 2, reported: 1, missing: 1 } });
    expect(delivery.deliverReport).toHaveBeenCalledOnce();
  });

  it("tells nobody about a report that another worker has finished or given up meanwhile", async () => {
    query.mockImplementation(async (sql: string) => ({ rows: sql.includes("RETURNING id::text") ? [row] : [], rowCount: sql.includes("status = 'completed'") ? 0 : 1 }));
    await generateReport(job());
    expect(update("status = 'completed'")).toBeDefined();
    expect(delivery.deliverReport).not.toHaveBeenCalled();
  });

  it.each([
    ["generation", () => iteratePayments.mockImplementation(() => { throw new Error("db at 10.0.0.5 gone"); })],
    ["storage", () => storage.storeReportObject.mockRejectedValue(new Error("s3 at 10.0.0.5 gone"))]
  ])("fails without hanging when %s breaks, and keeps internals out of the message", async (_name, breakIt) => {
    breakIt();
    await expect(generateReport(job())).rejects.toThrow("10.0.0.5");
    expect(update("status = 'completed'")).toBeUndefined();
    // People read that it failed; what broke is for the administrator.
    expect(delivery.failReport.mock.calls).toEqual([[expect.anything(), expect.objectContaining({ id: "job-1" }), "Laporan gagal", expect.stringContaining("10.0.0.5")]]);
    expect(delivery.deliverReport).not.toHaveBeenCalled();
  });
});

describe("the browser that draws PDFs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query.mockImplementation(async (sql: string) => ({ rows: sql.includes("RETURNING id::text") ? [{ ...row, format: "pdf" }] : [], rowCount: 1 }));
    loadReportData.mockResolvedValue(data);
    storage.storeReportObject.mockImplementation(async (_key: string, stream: Readable) => { stored = await drain(stream); });
    visual.isVisualReportConfigured.mockReturnValue(true);
  });
  let stored: Buffer;

  it("makes the file", async () => {
    visual.renderVisualReport.mockResolvedValue(Buffer.from("%PDF gambar"));
    await generateReport(job());
    expect(stored.toString()).toBe("%PDF gambar");
    expect(delivery.deliverReport).toHaveBeenCalledOnce();
  });

  it("leaves the file of another run alone that finished first", async () => {
    visual.renderVisualReport.mockRejectedValue(new Error("The print page answered 404"));
    query.mockImplementation(async (sql: string) => ({ rows: sql.includes("RETURNING id::text") ? [{ ...row, format: "pdf" }] : [], rowCount: sql.startsWith("SELECT 1") ? 0 : 1 }));
    await generateReport(job(0));
    expect(storage.storeReportObject).not.toHaveBeenCalled();
    expect(delivery.deliverReport).not.toHaveBeenCalled();
    expect(delivery.failReport).not.toHaveBeenCalled();
  });

  it("is replaced by the plain PDF, at once, when it fails", async () => {
    visual.renderVisualReport.mockRejectedValue(new Error("ECONNREFUSED"));
    await generateReport(job(0));
    expect(stored.subarray(0, 5).toString()).toBe("%PDF-");
    expect(delivery.deliverReport).toHaveBeenCalledOnce();
    expect(delivery.failReport).not.toHaveBeenCalled();
  });
});

describe("writePdfReport", () => {
  const plain = layoutOfType("full");
  const render = async (layout = plain, notice?: string) => {
    const stream = new PassThrough();
    const [file] = await Promise.all([drain(stream), writePdfReport(data, layout, stream, notice)]);
    return file;
  };

  it("adds the letterhead, logo and signature only when they are given", async () => {
    const branded = await render(layoutOfType("full", { organizationName: "Bapenda", header: "Jl. Pemuda", footer: "Resmi", signatureText: "Kepala", logo: { dataUri: PNG } }));
    expect((await render()).toString("latin1")).not.toContain("/Subtype /Image");
    expect(branded.toString("latin1")).toContain("/Subtype /Image");
    expect(branded.length).toBeGreaterThan((await render()).length);
  });

  it("writes only the requested sections", async () => {
    expect((await render(layoutOfType("rankings"))).length).toBeLessThan((await render()).length);
  });

  it("accepts a logo only when its bytes are really an image", () => {
    expect(readLogo(PNG)).toMatchObject({ extension: "png", width: 1, height: 1 });
    const broken = `data:image/png;base64,${Buffer.concat([Buffer.from(PNG.split(",")[1], "base64").subarray(0, 12), Buffer.alloc(30)]).toString("base64")}`;
    for (const dataUri of ["https://example.com/logo.png", "data:image/svg+xml;base64,PHN2Zz4=", `data:image/png;base64,${Buffer.from("bukan gambar").toString("base64")}`, broken]) {
      expect(readLogo(dataUri)).toBeUndefined();
    }
  });
});
