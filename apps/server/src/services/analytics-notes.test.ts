import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const logAudit = vi.fn();
const invalidateCacheByPrefix = vi.fn();

vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query }) }));
vi.mock("../db/redis", () => ({
  getCached: vi.fn((_key: string, loader: () => Promise<unknown>) => loader()),
  invalidateCacheByPrefix: (...args: unknown[]) => invalidateCacheByPrefix(...args),
}));
vi.mock("./audit-service", () => ({ logAudit: (...args: unknown[]) => logAudit(...args) }));

import { deleteReportingNote, getReportingMatrix, getReportingMatrixDetail, upsertReportingNote } from "./analytics-service";

const REGION_ID = "11111111-1111-4111-8111-111111111111";
const audit = { endpoint: `/api/analytics/reporting-matrix/${REGION_ID}/2026-03/note`, method: "PUT" };

beforeEach(() => {
  query.mockReset();
  logAudit.mockReset();
  invalidateCacheByPrefix.mockReset();
});

describe("upsertReportingNote", () => {
  it("upserts by (region, month), invalidates the analytics cache and audits the change", async () => {
    query.mockResolvedValue({
      rows: [{ note: "Data tertunda", updated_by: "operator-1", updated_at: new Date("2026-04-01T00:00:00Z") }],
    });

    const note = await upsertReportingNote(REGION_ID, "2026-03", "Data tertunda", "operator-1", audit);

    expect(note).toEqual({ note: "Data tertunda", updatedBy: "operator-1", updatedAt: "2026-04-01T00:00:00.000Z" });
    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("INSERT INTO reporting_matrix_notes");
    expect(sql).toContain("ON CONFLICT (region_id, period)");
    expect(values).toEqual([REGION_ID, "2026-03-01", "Data tertunda", "operator-1"]);
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("analytics");
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "reporting_note",
        action: "upsert",
        resource: "reporting_matrix_note",
        resource_id: `${REGION_ID}:2026-03`,
        user_id: "operator-1",
        details: { note: "Data tertunda" },
      })
    );
  });

  it("returns 404 for an unknown region without auditing", async () => {
    query.mockResolvedValue({ rows: [] });

    await expect(upsertReportingNote(REGION_ID, "2026-03", "x", "operator-1", audit)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(logAudit).not.toHaveBeenCalled();
    expect(invalidateCacheByPrefix).not.toHaveBeenCalled();
  });
});

describe("deleteReportingNote", () => {
  it("deletes the note and audits it with the removed text", async () => {
    query.mockResolvedValue({ rows: [{ note: "Lama" }] });

    await deleteReportingNote(REGION_ID, "2026-03", "admin-1", { ...audit, method: "DELETE" });

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("DELETE FROM reporting_matrix_notes");
    expect(values).toEqual([REGION_ID, "2026-03-01"]);
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("analytics");
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "reporting_note",
        action: "delete",
        resource: "reporting_matrix_note",
        resource_id: `${REGION_ID}:2026-03`,
        details: { note: "Lama" },
      })
    );
  });

  it("returns 404 when there is no note", async () => {
    query.mockResolvedValue({ rows: [] });

    await expect(deleteReportingNote(REGION_ID, "2026-03", "admin-1", audit)).rejects.toMatchObject({ statusCode: 404 });
    expect(logAudit).not.toHaveBeenCalled();
  });
});

