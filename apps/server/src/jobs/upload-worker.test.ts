import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pool = vi.hoisted(() => ({ query: vi.fn(), connect: vi.fn() }));
const client = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn() }));
const readUploadObject = vi.hoisted(() => vi.fn());
vi.mock("../db/postgres", () => ({ getPgPool: () => pool }));
vi.mock("../services/storage-service", () => ({ readUploadObject }));

import { processUpload } from "./upload-worker";

import type { Job } from "bullmq";

// Staging itself runs against PostgreSQL in src/integration/staged-upload.integration.test.ts;
// these tests cover what happens around it.
async function workbook(rows: unknown[][]): Promise<string> {
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Data").addRows(rows as never[]);
  return Buffer.from(await book.xlsx.writeBuffer()).toString("base64");
}

/** A job whose file is in storage. */
function job(content: string | null, options: Partial<Job> = {}) {
  readUploadObject.mockResolvedValue(content === null ? null : Buffer.from(content, "base64"));
  return { id: "job-1", attemptsMade: 0, opts: { attempts: 3 }, data: { uploadId: "upload-1" }, ...options } as unknown as Job;
}
const failedUpdate = () => client.query.mock.calls.find(([sql]) => String(sql).includes("status = 'failed'"));
const HEADER = ["kode_bps", "nama_wilayah", "periode", "nominal", "sumber"];

describe("processUpload", () => {
  beforeEach(() => {
    // The list of regions is empty here; everything else on the pool is about the upload.
    pool.query.mockReset().mockImplementation(async (sql: string) => ({ rows: /FROM region/.test(sql) ? [] : [{ id: "upload-1", storage_path: "berkas.xlsx" }] }));
    client.query.mockReset().mockResolvedValue({ rows: [] });
    client.release.mockReset();
    pool.connect.mockReset().mockResolvedValue(client);
  });

  it("leaves an upload alone when it is already under review or was cancelled", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await processUpload(job(await workbook([HEADER, ["3319", "Kudus", "2026-01", 1, "PAD"]])));
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it.each([
    ["a file that is not a workbook", async () => Buffer.from("bukan excel").toString("base64")],
    ["missing required columns", () => workbook([["foo", "bar"], [1, 2]])],
    ["no data rows", () => workbook([HEADER])],
    ["a file that is gone from storage", async () => null]
  ])("fails at once, without retries, for %s", async (_label, build) => {
    await expect(processUpload(job(await build()))).resolves.toBeUndefined();
    const [, params] = failedUpdate()!;
    expect(JSON.parse(params[1])[0]).toMatchObject({ row: 0, column: "file" });
  });

  it("drops the rows when the upload is cancelled while its file is being read", async () => {
    client.query.mockResolvedValue({ rows: [] }); // No longer `parsing`.
    await processUpload(job(await workbook([HEADER, ["3319", "Kudus", "2026-01", 1, "PAD"]])));
    const statements = client.query.mock.calls.map(([sql]) => String(sql));
    expect(statements.some((sql) => sql.includes("FOR UPDATE"))).toBe(true);
    expect(statements.filter((sql) => /INSERT|UPDATE uploads/.test(sql))).toEqual([]);
  });

  it("retries an outage and only reports failure to the user on the last attempt", async () => {
    const buffer = await workbook([HEADER, ["3319", "Kudus", "2026-01", 1, "PAD"]]);
    client.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE")) throw new Error("connection refused at 10.0.0.5");
      return { rows: [] };
    });
    await expect(processUpload(job(buffer))).rejects.toThrow("connection refused");
    expect(failedUpdate()).toBeUndefined();
    expect(client.release).toHaveBeenCalled();

    await expect(processUpload(job(buffer, { attemptsMade: 2 }))).rejects.toThrow("connection refused");
    // Internal detail stays out of what the user reads.
    expect(failedUpdate()![1][1]).not.toContain("10.0.0.5");
    expect(failedUpdate()![1][2]).toContain("10.0.0.5");
  });
});
