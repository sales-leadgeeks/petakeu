import { PassThrough, type Readable } from "node:stream";

import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
const storage = vi.hoisted(() => ({ uploadReportStream: vi.fn(), getReportDownloadUrl: vi.fn() }));
const loadReportData = vi.hoisted(() => vi.fn());
const iteratePayments = vi.hoisted(() => vi.fn());
vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query }) }));
vi.mock("../services/storage-service", () => storage);
vi.mock("../reports/report-data", async (original) => ({ ...(await original<object>()), loadReportData, iteratePayments }));

import { decodeSafeLogo, writePdfReport } from "../reports/report-pdf";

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
const job = (overrides: Partial<ReportJobData> = {}) =>
  ({ data: { jobId: "job-1", period: "2026-01", regionIds: ["r1"], format: "excel", ...overrides } }) as unknown as Job<ReportJobData>;
const update = (status: string) => query.mock.calls.find(([sql]) => String(sql).includes(`status = '${status}'`));

async function drain(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe("generateReport", () => {
  let stored: Buffer;
  beforeEach(() => {
    vi.clearAllMocks();
    query.mockResolvedValue({ rows: [] });
    loadReportData.mockResolvedValue(data);
    iteratePayments.mockImplementation(async function* () { /* no payments */ });
    storage.getReportDownloadUrl.mockResolvedValue("https://storage/job-1");
    storage.uploadReportStream.mockImplementation(async (_key: string, stream: Readable) => {
      stored = await drain(stream);
    });
  });

  it.each([["excel", "PK", "job-1.xlsx"], ["pdf", "%PDF", "job-1.pdf"]] as const)("streams a %s file to storage and stores its key figures", async (format, magic, key) => {
    await generateReport(job({ format }));
    expect(stored.subarray(0, magic.length).toString()).toBe(magic);
    expect(storage.uploadReportStream.mock.calls[0][0]).toBe(key);
    const summary = JSON.parse(update("completed")![1][2]);
    expect(summary).toEqual({ ...data.totals, regions: 1, missingData: { expected: 2, reported: 1, missing: 1 } });
  });

  it.each([
    ["generation", () => iteratePayments.mockImplementation(() => { throw new Error("db at 10.0.0.5 gone"); })],
    ["storage", () => storage.uploadReportStream.mockRejectedValue(new Error("s3 at 10.0.0.5 gone"))]
  ])("fails without hanging when %s breaks, and keeps internals out of the message", async (_name, breakIt) => {
    breakIt();
    await expect(generateReport(job())).rejects.toThrow("10.0.0.5");
    expect(update("completed")).toBeUndefined();
    expect(update("failed")![1][1]).toBe("Laporan gagal dibuat karena gangguan sistem. Coba buat ulang.");
  });
});

describe("writePdfReport", () => {
  const render = async (options?: Parameters<typeof writePdfReport>[3], sections: Parameters<typeof writePdfReport>[1] = ["summary", "regions", "missing"]) => {
    const stream = new PassThrough();
    const [file] = await Promise.all([drain(stream), writePdfReport(data, sections, stream, options)]);
    return file;
  };

  it("adds the letterhead, logo and signature only when they are given", async () => {
    const plain = await render();
    const branded = await render({ branding: { organizationName: "Bapenda", header: "Jl. Pemuda", footer: "Resmi", signatureText: "Kepala", logo: { dataUri: PNG } } });
    expect(plain.toString("latin1")).not.toContain("/Subtype /Image");
    expect(branded.toString("latin1")).toContain("/Subtype /Image");
    expect(branded.length).toBeGreaterThan(plain.length);
  });

  it("writes only the requested sections", async () => {
    expect((await render(undefined, ["summary"])).length).toBeLessThan((await render()).length);
  });

  it("accepts a logo only when its bytes are really an image", () => {
    expect(decodeSafeLogo({ logo: { dataUri: PNG } })).toBeInstanceOf(Buffer);
    for (const dataUri of ["https://example.com/logo.png", "data:image/svg+xml;base64,PHN2Zz4=", `data:image/png;base64,${Buffer.from("bukan gambar").toString("base64")}`]) {
      expect(decodeSafeLogo({ logo: { dataUri } })).toBeUndefined();
    }
  });
});
