import { types } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  approveWorkflow,
  assertFiscalPeriodUnlocked,
  findLockedPeriods,
  listFiscalPeriodLocks,
  listWorkflows,
  publishWorkflow,
  reviewWorkflow,
  submitUpload,
} from "./approval-service";
import { notifyApprovalTransition } from "./approval-notification-service";
import { registerTarget } from "./analytics-service";
import { clearScopeCache, scopeFilterSql } from "./scope-service";

const { query, clientQuery, release } = vi.hoisted(() => ({ query: vi.fn(), clientQuery: vi.fn(), release: vi.fn() }));

vi.mock("../db/postgres", () => ({
  getPgPool: () => ({ query, connect: async () => ({ query: clientQuery, release }) }),
}));
vi.mock("./approval-notification-service", () => ({ notifyApprovalTransition: vi.fn(), isSafeEmailAddress: () => true }));
vi.mock("../db/redis", () => ({
  getCached: vi.fn(),
  invalidateCaches: vi.fn().mockResolvedValue(undefined),
}));

function workflowRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "wf-1",
    upload_id: "up-1",
    period: "2026-07-01",
    status: "under_review",
    submitted_by: "operator-1",
    submitted_at: "2026-08-01T00:00:00.000Z",
    reviewed_by: null,
    reviewed_at: null,
    review_notes: null,
    review_metadata: {},
    approved_by: null,
    approved_at: null,
    published_by: null,
    published_at: null,
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
    upload_filename: "jatim-juli.xlsx",
    upload_created_by: "operator-1",
    upload_row_count: 38,
    upload_confirmed_at: null,
    total_count: "7",
    ...overrides,
  };
}

// A DATE column exactly as node-pg hands it to the service: a Date at *local* midnight.
// Under TZ=Asia/Jakarta a toISOString() read of this value is the previous day (2026-06-30).
const parsePgDate = types.getTypeParser(1082) as (value: string) => Date;

beforeEach(() => {
  query.mockReset();
  clientQuery.mockReset();
  release.mockReset();
  clearScopeCache();
});

describe("listWorkflows", () => {
  it("maps rows to list items with upload metadata and the window total", async () => {
    query.mockResolvedValueOnce({ rows: [workflowRow()] });
    const result = await listWorkflows();
    expect(result.total).toBe(7);
    expect(result.data[0]).toMatchObject({
      id: "wf-1",
      uploadId: "up-1",
      period: "2026-07",
      status: "under_review",
      upload: { filename: "jatim-juli.xlsx", createdBy: "operator-1", rowCount: 38, confirmedAt: null },
    });
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).not.toContain("WHERE");
    expect(sql).toContain("JOIN uploads u ON u.id = w.upload_id");
    expect(params).toEqual([50, 0]);
  });

  it("applies status, period and pagination as bound parameters", async () => {
    query.mockResolvedValueOnce({ rows: [workflowRow({ status: "approved", total_count: "21" })] });
    const result = await listWorkflows({ status: "approved", period: "2026-07", limit: 10, offset: 20 });
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("w.status = $1");
    expect(sql).toContain("w.period = $2::date");
    expect(sql).toContain("LIMIT $3 OFFSET $4");
    expect(params).toEqual(["approved", "2026-07-01", 10, 20]);
    expect(result.total).toBe(21);
  });

  it("caps the page size and counts separately past the last page", async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 3 }] });
    const result = await listWorkflows({ limit: 10_000, offset: 400 });
    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([200, 400]);
    expect(result).toEqual({ data: [], total: 3 });
  });

  it("applies a scope filter when one is supplied (wired by Step 5.3)", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    const scope = vi.fn((alias: string, first: number) => ({
      clause: `${alias}.created_by = $${first}`,
      params: ["operator-1"],
    }));
    await listWorkflows({ status: "draft", scope });
    expect(scope).toHaveBeenCalledWith("u", 2);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("(u.created_by = $2)");
    expect(sql).toContain("LIMIT $3 OFFSET $4");
    expect(params).toEqual(["draft", "operator-1", 50, 0]);
  });

  it("rejects an invalid status or period before querying", async () => {
    await expect(listWorkflows({ status: "bogus" as never })).rejects.toMatchObject({ statusCode: 400 });
    await expect(listWorkflows({ period: "2026-13" })).rejects.toMatchObject({ statusCode: 400 });
    expect(query).not.toHaveBeenCalled();
  });
});

describe("listFiscalPeriodLocks", () => {
  it("returns locks as YYYY-MM periods", async () => {
    query.mockResolvedValueOnce({
      rows: [{ period: "2026-06-01", locked_at: "2026-07-05T00:00:00.000Z", locked_by: "admin-1", reason: null }],
    });
    await expect(listFiscalPeriodLocks()).resolves.toEqual([
      { period: "2026-06", lockedAt: "2026-07-05T00:00:00.000Z", lockedBy: "admin-1", reason: null },
    ]);
  });
});

describe("DATE columns parsed by node-pg keep their calendar month in any timezone", () => {
  // Pin a zone ahead of UTC: under TZ=UTC a toISOString() read passes by accident,
  // so these tests would not catch the regression on a UTC CI runner.
  const originalTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Asia/Jakarta";
  });
  afterAll(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it("listWorkflows returns 2026-07 for a period DATE of 2026-07-01", async () => {
    query.mockResolvedValueOnce({ rows: [workflowRow({ period: parsePgDate("2026-07-01") })] });
    const result = await listWorkflows();
    expect(result.data[0].period).toBe("2026-07");
  });

  it("listWorkflows keeps a January DATE in the same year (no year rollover)", async () => {
    query.mockResolvedValueOnce({ rows: [workflowRow({ period: parsePgDate("2026-01-01") })] });
    const result = await listWorkflows();
    expect(result.data[0].period).toBe("2026-01");
  });

  it("listFiscalPeriodLocks returns 2026-07 for a locked DATE of 2026-07-01", async () => {
    query.mockResolvedValueOnce({
      rows: [{ period: parsePgDate("2026-07-01"), locked_at: "2026-08-05T00:00:00.000Z", locked_by: "admin-1", reason: null }],
    });
    await expect(listFiscalPeriodLocks()).resolves.toEqual([
      { period: "2026-07", lockedAt: "2026-08-05T00:00:00.000Z", lockedBy: "admin-1", reason: null },
    ]);
  });

  it("reviewWorkflow checks the lock for the workflow's real month (2026-07-01, not 2026-06-01)", async () => {
    const lockParams: unknown[][] = [];
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM approval_workflows")) return { rows: [workflowRow({ period: parsePgDate("2026-07-01") })] };
      if (sql.includes("fiscal_period_locks")) {
        lockParams.push(params ?? []);
        return { rows: [{ locked: true }] };
      }
      return { rows: [] };
    });

    await expect(reviewWorkflow("wf-1", { id: "operator-1", role: "operator" })).rejects.toMatchObject({
      statusCode: 409,
      message: "Periode 2026-07 telah dikunci oleh admin.",
      details: { lockedPeriods: ["2026-07"] },
    });
    expect(lockParams).toEqual([["2026-07-01"]]);
  });
});

describe("period lock pre-checks", () => {
  it("assertFiscalPeriodUnlocked throws a 409 with the Indonesian message", async () => {
    query.mockResolvedValueOnce({ rows: [{ locked: true }] });
    await expect(assertFiscalPeriodUnlocked("2026-07")).rejects.toMatchObject({
      statusCode: 409,
      message: "Periode 2026-07 telah dikunci oleh admin.",
      details: { lockedPeriods: ["2026-07"] },
    });
  });

  it("findLockedPeriods de-duplicates and ignores malformed periods", async () => {
    query.mockResolvedValueOnce({ rows: [{ period: "2026-07" }] });
    await expect(findLockedPeriods(["2026-07", "2026-07", "2026-08", "bad"])).resolves.toEqual(["2026-07"]);
    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([["2026-07-01", "2026-08-01"]]);
    await expect(findLockedPeriods([])).resolves.toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("registerTarget on a locked period answers 409 and never attempts the INSERT", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("fiscal_period_locks")) return { rows: [{ locked: true }] };
      if (sql.includes("FROM user_region_scopes")) return { rows: [] };
      throw new Error(`unexpected query: ${sql}`);
    });
    await expect(
      registerTarget({ regionId: "region-1", period: "2026-07", revenueType: "setoran", target: 1000 }, { id: "operator-1", role: "operator" })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Periode 2026-07 telah dikunci oleh admin.",
    });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("INSERT"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Region scope (Step 5.3)
// ---------------------------------------------------------------------------

const JATIM = "00000000-0000-4000-8000-000000000035";
const SURABAYA = "00000000-0000-4000-8000-000000003578";
const BANDUNG = "00000000-0000-4000-8000-000000003273";
const scopedOperator = { id: "op-jatim", role: "operator" as const };

function scopeAnswer(sql: string, params: unknown[] = []): { rows: unknown[] } | undefined {
  if (sql.includes("FROM user_region_scopes WHERE user_sub")) {
    return { rows: params[0] === "op-jatim" ? [{ region_id: JATIM }] : [] };
  }
  if (sql.includes("WITH RECURSIVE scope_tree")) return { rows: [{ id: JATIM }, { id: SURABAYA }] };
  if (sql.includes("SELECT id::text AS id, name FROM regions")) {
    return { rows: (params[0] as string[]).map((id) => ({ id, name: id === BANDUNG ? "Kota Bandung" : id })) };
  }
  return undefined;
}

describe("listWorkflows region scope", () => {
  it("scoped operator sees only in-scope workflows (scopeFilterSql applied to the uploads alias)", async () => {
    // The database applies the predicate; the mock returns only the in-scope workflow.
    query.mockResolvedValueOnce({ rows: [workflowRow({ id: "wf-jatim", total_count: "1" })] });
    const scope = (alias: string, first: number) =>
      scopeFilterSql("op-jatim", { unrestricted: false, regionIds: [JATIM, SURABAYA], provinceIds: [] }, alias, first);

    const result = await listWorkflows({ status: "under_review", scope });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("u.created_by = $2");
    expect(sql).toContain("scope_s.upload_id = u.id");
    expect(sql).toContain("ANY($3::uuid[])");
    expect(sql).toContain("LIMIT $4 OFFSET $5");
    expect(params).toEqual(["under_review", "op-jatim", [JATIM, SURABAYA], 50, 0]);
    expect(result).toMatchObject({ total: 1, data: [{ id: "wf-jatim" }] });
  });
});

describe("submitUpload / reviewWorkflow region scope", () => {
  it("submitUpload by a scoped operator on an upload of someone else -> 404, nothing written", async () => {
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params);
      if (scoped) return scoped;
      if (sql.includes("FROM uploads")) return { rows: [{ id: "up-1", status: "parsed", summary: null }] };
      if (sql.includes("GROUP BY region_id")) return { rows: [] };
      return { rows: [] };
    });

    await expect(submitUpload("up-1", scopedOperator)).rejects.toMatchObject({ statusCode: 404 });
    expect(clientQuery.mock.calls.some(([sql]) => /^\s*(INSERT|UPDATE)\b/.test(String(sql)))).toBe(false);
    expect(clientQuery).toHaveBeenCalledWith("ROLLBACK");
  });

  it("reviewWorkflow on the own upload with an out-of-scope staged region -> 403", async () => {
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params);
      if (scoped) return scoped;
      if (sql.includes("SELECT EXISTS(SELECT 1 FROM uploads")) return { rows: [{ visible: true }] };
      if (sql.includes("FROM approval_workflows")) return { rows: [workflowRow()] };
      if (sql.includes("GROUP BY region_id")) return { rows: [{ region_id: SURABAYA, row_count: 1 }, { region_id: BANDUNG, row_count: 1 }] };
      return { rows: [] };
    });

    await expect(reviewWorkflow("wf-1", scopedOperator, { notes: "ok" })).rejects.toMatchObject({
      statusCode: 403,
      message: "Anda tidak memiliki akses untuk wilayah: Kota Bandung",
    });
    expect(clientQuery.mock.calls.some(([sql]) => /^\s*(INSERT|UPDATE)\b/.test(String(sql)))).toBe(false);
  });

  it("reviewWorkflow by an unscoped operator is unaffected by staged regions", async () => {
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params);
      if (scoped) return scoped;
      if (sql.includes("FROM approval_workflows")) return { rows: [workflowRow()] };
      if (sql.includes("fiscal_period_locks")) return { rows: [{ locked: false }] };
      if (sql.includes("UPDATE approval_workflows")) return { rows: [workflowRow({ reviewed_by: "operator-1" })] };
      return { rows: [] };
    });
    await expect(reviewWorkflow("wf-1", { id: "operator-1", role: "operator" })).resolves.toMatchObject({ reviewedBy: "operator-1" });
    expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes("GROUP BY region_id"))).toBe(false);
  });
});

describe("registerTarget region scope", () => {
  it("a scoped operator registering a target outside the scope -> 403 before any write", async () => {
    query.mockImplementation(async (sql: string, params?: unknown[]) => scopeAnswer(sql, params) ?? { rows: [] });
    await expect(registerTarget({ regionId: BANDUNG, period: "2026-07", revenueType: "setoran", target: 1000 }, scopedOperator)).rejects.toMatchObject({
      statusCode: 403,
      details: { code: "REGION_SCOPE", regionIds: [BANDUNG] },
    });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO revenue_targets"))).toBe(false);
  });

  it("admin is unrestricted (no scope query)", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("fiscal_period_locks")) return { rows: [{ locked: true }] };
      throw new Error(`unexpected query: ${sql}`);
    });
    await expect(
      registerTarget({ regionId: BANDUNG, period: "2026-07", revenueType: "setoran", target: 1000 }, { id: "admin-1", role: "admin" })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("approval notifications", () => {
  const notify = vi.mocked(notifyApprovalTransition);
  beforeEach(() => {
    notify.mockReset();
  });

  const commitIndexAtNotify = () => {
    let commitSeen = false;
    notify.mockImplementation(() => {
      commitSeen = clientQuery.mock.calls.some(([sql]) => sql === "COMMIT");
    });
    return () => commitSeen;
  };

  it("submitUpload notifies once with 'submitted' only after COMMIT and stores submitterEmail", async () => {
    const afterCommit = commitIndexAtNotify();
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM uploads") && !sql.includes("approval")) return { rows: [{ id: "up-1", status: "parsed", summary: null }] };
      if (sql.includes("FROM approval_workflows")) return { rows: [] };
      if (sql.includes("INSERT INTO approval_workflows")) return { rows: [{ id: "wf-1" }] };
      if (sql.includes("UPDATE approval_workflows")) return { rows: [workflowRow()] };
      return { rows: [] };
    });
    const actor = { id: "operator-1", role: "operator" as const, email: "op@example.org" };
    await expect(submitUpload("up-1", actor, "2026-07")).resolves.toMatchObject({ id: "wf-1" });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: "submitted", actor }));
    expect(afterCommit()).toBe(true);
    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO approval_workflow_events"));
    expect(JSON.parse((insert?.[1] as unknown[])[7] as string)).toEqual({ period: "2026-07", submitterEmail: "op@example.org" });
  });

  it("submitUpload records a null submitterEmail when the actor has none", async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM uploads") && !sql.includes("approval")) return { rows: [{ id: "up-1", status: "parsed", summary: null }] };
      if (sql.includes("FROM approval_workflows")) return { rows: [] };
      if (sql.includes("INSERT INTO approval_workflows")) return { rows: [{ id: "wf-1" }] };
      if (sql.includes("UPDATE approval_workflows")) return { rows: [workflowRow()] };
      return { rows: [] };
    });
    await submitUpload("up-1", { id: "operator-1", role: "operator" });
    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO approval_workflow_events"));
    expect(JSON.parse((insert?.[1] as unknown[])[7] as string).submitterEmail).toBeNull();
  });

  it("reviewWorkflow, approveWorkflow and publishWorkflow notify after COMMIT", async () => {
    const afterCommit = commitIndexAtNotify();
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM approval_workflows")) {
        return { rows: [workflowRow({ status: "approved", reviewed_at: "2026-08-02T00:00:00.000Z" })] };
      }
      if (sql.includes("fiscal_period_locks")) return { rows: [{ locked: false }] };
      if (sql.includes("UPDATE approval_workflows")) return { rows: [workflowRow()] };
      return { rows: [] };
    });
    await reviewWorkflow("wf-1", { id: "operator-1", role: "operator" }, { notes: "periksa" }).catch(() => undefined);
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM approval_workflows")) return { rows: [workflowRow({ reviewed_at: "2026-08-02T00:00:00.000Z" })] };
      if (sql.includes("fiscal_period_locks")) return { rows: [{ locked: false }] };
      if (sql.includes("UPDATE approval_workflows")) return { rows: [workflowRow()] };
      return { rows: [] };
    });
    await reviewWorkflow("wf-1", { id: "operator-1", role: "operator" }, { notes: "periksa" });
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: "reviewed", notes: "periksa" }));
    expect(afterCommit()).toBe(true);
    await approveWorkflow("wf-1", { id: "admin-1", role: "admin" });
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: "approved" }));
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM approval_workflows")) return { rows: [workflowRow({ status: "approved" })] };
      if (sql.includes("fiscal_period_locks")) return { rows: [{ locked: false }] };
      if (sql.includes("UPDATE approval_workflows")) return { rows: [workflowRow({ status: "published" })] };
      return { rows: [] };
    });
    await publishWorkflow("wf-1", { id: "admin-1", role: "admin" });
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: "published" }));
  });

  it("does not notify when the transaction fails", async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM approval_workflows")) return { rows: [workflowRow({ status: "draft" })] };
      return { rows: [] };
    });
    await expect(reviewWorkflow("wf-1", { id: "operator-1", role: "operator" })).rejects.toMatchObject({ statusCode: 409 });
    expect(notify).not.toHaveBeenCalled();
  });

  it("a notifier that throws synchronously still lets the action resolve", async () => {
    notify.mockImplementation(() => {
      throw new Error("boom");
    });
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM approval_workflows")) return { rows: [workflowRow()] };
      if (sql.includes("fiscal_period_locks")) return { rows: [{ locked: false }] };
      if (sql.includes("UPDATE approval_workflows")) return { rows: [workflowRow({ reviewed_by: "operator-1" })] };
      return { rows: [] };
    });
    await expect(reviewWorkflow("wf-1", { id: "operator-1", role: "operator" })).resolves.toMatchObject({ reviewedBy: "operator-1" });
  });
});
