import { beforeEach, describe, expect, it, vi } from "vitest";

import { invalidateDefisitwatchCache } from "./defisitwatch-service";
import { clearScopeCache } from "./scope-service";
import { normalizeAlias, validateUploadRow } from "./upload-validation";
import {
  cancelUpload,
  confirmUpload,
  createRegionAlias,
  getUpload,
  getUploadRows,
  listUploads,
  updateRegionAlias,
  updateUploadRow,
} from "./upload-service";

import type { ScopeActor } from "../types/approval";

const { query, clientQuery, release, enqueueAlertEvaluation, recordMvRefresh } = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
  enqueueAlertEvaluation: vi.fn(),
  recordMvRefresh: vi.fn(),
}));

vi.mock("../db/postgres", () => ({
  getPgPool: () => ({ query, connect: async () => ({ query: clientQuery, release }) }),
}));
vi.mock("../jobs/upload-worker", () => ({ uploadQueue: { add: vi.fn() } }));
vi.mock("../jobs/alert-evaluation-queue", () => ({ enqueueAlertEvaluation }));
vi.mock("./geo-service", () => ({ invalidateChoroplethCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./region-service", () => ({ invalidateRegionCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./fiscal-service", () => ({ invalidateFiscalCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./defisitwatch-service", () => ({ invalidateDefisitwatchCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./rankfin-service", () => ({ invalidateRankfinCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./freshness-service", () => ({ recordMvRefresh }));
vi.mock("./audit-service", () => ({ logAudit: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./upload-validation", async () => {
  const actual = await vi.importActual<typeof import("./upload-validation")>("./upload-validation");
  return { ...actual, validateUploadRow: vi.fn(), loadValidationContext: vi.fn().mockResolvedValue({}) };
});

const admin: ScopeActor = { id: "admin-1", role: "admin" };
/** Operator with zero `user_region_scopes` rows: unrestricted (backward compatible). */
const operator: ScopeActor = { id: "operator-1", role: "operator" };

function uploadRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "up-1",
    filename: "jatim-juli.xlsx",
    mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size_bytes: 1024,
    status: "awaiting_confirmation",
    hash: "abc",
    errors: [],
    summary: null,
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
    created_by: "operator-1",
    row_count: 2,
    ...overrides,
  };
}

function stagedRow(rowNumber: number, period: string) {
  return {
    id: `row-${rowNumber}`,
    upload_id: "up-1",
    row_number: rowNumber,
    revision: 1,
    raw_values: {},
    source_raw: "PKB",
    region_id: "region-1",
    period: `${period}-01`,
    gross_amount: "1000",
    share_amount: "150",
    net_amount: "850",
    target_amount: null,
    status: "valid",
    error_count: 0,
    warning_count: 0,
    acknowledged_warning_ids: [],
  };
}

beforeEach(() => {
  query.mockReset();
  clientQuery.mockReset();
  release.mockReset();
  enqueueAlertEvaluation.mockReset();
  recordMvRefresh.mockReset().mockResolvedValue(undefined);
  vi.mocked(validateUploadRow).mockReset();
  clearScopeCache();
});

describe("upload approval status", () => {
  it("GET /uploads items include approval (or null when never submitted)", async () => {
    query.mockResolvedValueOnce({
      rows: [
        uploadRow({ approval_workflow_id: "wf-1", approval_status: "under_review" }),
        uploadRow({ id: "up-2", approval_workflow_id: null, approval_status: null }),
      ],
    });
    const uploads = await listUploads(admin);
    expect(String(query.mock.calls[0]?.[0])).toContain("LEFT JOIN approval_workflows w ON w.upload_id = u.id");
    expect(uploads[0]?.approval).toEqual({ workflowId: "wf-1", status: "under_review" });
    expect(uploads[1]?.approval).toBeNull();
  });

  it("GET /uploads/:id includes approval", async () => {
    query.mockResolvedValueOnce({ rows: [uploadRow({ approval_workflow_id: "wf-1", approval_status: "published" })] });
    const upload = await getUpload("up-1", admin);
    expect(upload?.approval).toEqual({ workflowId: "wf-1", status: "published" });
    expect(query.mock.calls[0]?.[1]).toEqual(["up-1"]);
  });
});

describe("confirmUpload period-lock pre-check", () => {
  it("answers 409 with the Indonesian message and never attempts an INSERT", async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql === "BEGIN" || sql === "ROLLBACK") return { rows: [] };
      if (sql.startsWith("SELECT * FROM uploads")) return { rows: [uploadRow()] };
      if (sql.includes("FROM staged_upload_rows")) {
        return { rows: [stagedRow(1, "2026-07"), stagedRow(2, "2026-08"), stagedRow(3, "2026-07")] };
      }
      if (sql.includes("FROM fiscal_period_locks")) return { rows: [{ period: "2026-07" }] };
      if (sql.includes("FROM user_region_scopes")) return { rows: [] };
      throw new Error(`unexpected query: ${sql}`);
    });

    await expect(confirmUpload("up-1", operator)).rejects.toMatchObject({
      statusCode: 409,
      message: "Periode 2026-07 telah dikunci oleh admin; unggahan tidak dapat dikonfirmasi.",
      details: { lockedPeriods: ["2026-07"] },
    });

    const lockCall = clientQuery.mock.calls.find(([sql]) => String(sql).includes("fiscal_period_locks")) as [string, unknown[]];
    expect(lockCall[1]).toEqual([["2026-07-01", "2026-08-01"]]);
    expect(clientQuery.mock.calls.some(([sql]) => /^\s*(INSERT|UPDATE)\b/.test(String(sql)))).toBe(false);
    expect(clientQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(release).toHaveBeenCalledOnce();
    expect(query).not.toHaveBeenCalled();
  });
});

describe("confirmUpload alert trigger", () => {
  function confirmableClient() {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM uploads")) return { rows: [uploadRow()] };
      if (sql.includes("FROM staged_upload_rows")) {
        return { rows: [stagedRow(1, "2026-07"), stagedRow(2, "2026-07"), stagedRow(3, "2099-01")] };
      }
      if (sql.includes("RETURNING *")) return { rows: [uploadRow({ status: "persisted" })] };
      return { rows: [] };
    });
    query.mockResolvedValue({ rows: [] });
  }

  it("(i) a failing enqueue (Redis down) does not reject confirmUpload", async () => {
    confirmableClient();
    enqueueAlertEvaluation.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:6379"));

    await expect(confirmUpload("up-1", operator)).resolves.toMatchObject({ status: "persisted" });
    expect(enqueueAlertEvaluation).toHaveBeenCalledWith("2026-07");
  });

  it("stamps freshness after a successful MV refresh", async () => {
    confirmableClient();
    enqueueAlertEvaluation.mockResolvedValue(undefined);

    await confirmUpload("up-1", operator);

    expect(recordMvRefresh).toHaveBeenCalledTimes(1);
    const refreshOrder = query.mock.invocationCallOrder[
      query.mock.calls.findIndex(([sql]) => String(sql).includes("refresh_mv_payments_with_cut"))
    ];
    expect(recordMvRefresh.mock.invocationCallOrder[0]).toBeGreaterThan(refreshOrder);
  });

  it("a failing MV refresh does not reject the confirm and does NOT stamp freshness", async () => {
    confirmableClient();
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes("refresh_mv_payments_with_cut")) throw new Error("refresh failed");
      return { rows: [] };
    });

    await expect(confirmUpload("up-1", operator)).resolves.toMatchObject({ status: "persisted" });

    expect(query.mock.calls.some(([sql]) => String(sql).includes("refresh_mv_payments_with_cut"))).toBe(true);
    // "Data as of" must not claim a refresh that never happened.
    expect(recordMvRefresh).not.toHaveBeenCalled();
  });

  it("enqueues each distinct confirmed period up to the current month, after the MV refresh", async () => {
    confirmableClient();
    enqueueAlertEvaluation.mockResolvedValue(undefined);

    await confirmUpload("up-1", operator);

    // 2026-07 twice in the rows -> one job; the future 2099-01 is not evaluated.
    expect(enqueueAlertEvaluation.mock.calls).toEqual([["2026-07"]]);
    const refreshOrder = query.mock.invocationCallOrder[
      query.mock.calls.findIndex(([sql]) => String(sql).includes("refresh_mv_payments_with_cut"))
    ];
    expect(enqueueAlertEvaluation.mock.invocationCallOrder[0]).toBeGreaterThan(refreshOrder);
    // ...and after the watchlist cache invalidation, so the evaluator never reads stale data.
    const invalidateOrder = vi.mocked(invalidateDefisitwatchCache).mock.invocationCallOrder.at(-1) ?? Infinity;
    expect(enqueueAlertEvaluation.mock.invocationCallOrder[0]).toBeGreaterThan(invalidateOrder);
  });
});

// ---------------------------------------------------------------------------
// Region scope (Step 5.3)
// ---------------------------------------------------------------------------

const JATIM = "00000000-0000-4000-8000-000000000035";
const SURABAYA = "00000000-0000-4000-8000-000000003578";
const MALANG = "00000000-0000-4000-8000-000000003507";
const JABAR = "00000000-0000-4000-8000-000000000032";
const BANDUNG = "00000000-0000-4000-8000-000000003273";

const REGION_TREE: Record<string, { name: string; parent: string | null }> = {
  [JATIM]: { name: "Jawa Timur", parent: null },
  [SURABAYA]: { name: "Kota Surabaya", parent: JATIM },
  [MALANG]: { name: "Kabupaten Malang", parent: JATIM },
  [JABAR]: { name: "Jawa Barat", parent: null },
  [BANDUNG]: { name: "Kota Bandung", parent: JABAR },
};

/** Operator `op-jatim` has one DB scope row: the Jawa Timur province. */
const scopedOperator: ScopeActor = { id: "op-jatim", role: "operator" };

function descendants(ids: string[]): string[] {
  const out = new Set(ids.filter((id) => id in REGION_TREE));
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, region] of Object.entries(REGION_TREE)) {
      if (region.parent && out.has(region.parent) && !out.has(id)) {
        out.add(id);
        grew = true;
      }
    }
  }
  return [...out];
}

/** Answers the scope-service queries; `undefined` = not a scope query. */
function scopeAnswer(sql: string, params: unknown[] = [], visible = true): { rows: unknown[] } | undefined {
  if (sql.includes("FROM user_region_scopes WHERE user_sub")) {
    return { rows: params[0] === "op-jatim" ? [{ region_id: JATIM }] : [] };
  }
  if (sql.includes("WITH RECURSIVE scope_tree")) {
    return { rows: descendants(params[0] as string[]).map((id) => ({ id })) };
  }
  if (sql.includes("SELECT id::text AS id, name FROM regions")) {
    return { rows: (params[0] as string[]).map((id) => ({ id, name: REGION_TREE[id]?.name ?? id })) };
  }
  if (sql.includes("SELECT EXISTS(SELECT 1 FROM uploads u")) {
    return { rows: [{ visible }] };
  }
  return undefined;
}

function scopedStagedRow(rowNumber: number, regionId: string | null) {
  return { ...stagedRow(rowNumber, "2026-07"), id: `row-${rowNumber}`, region_id: regionId };
}

function wroteAnything(): boolean {
  return clientQuery.mock.calls.some(([sql]) => /^\s*(INSERT|UPDATE|DELETE)\b/.test(String(sql)));
}

describe("confirmUpload region scope", () => {
  function confirmClient(rows: unknown[], options: { visible?: boolean; status?: string; createdBy?: string } = {}) {
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params, options.visible ?? true);
      if (scoped) return scoped;
      if (sql.startsWith("SELECT * FROM uploads")) {
        return { rows: [uploadRow({ status: options.status ?? "awaiting_confirmation", created_by: options.createdBy ?? "op-jatim" })] };
      }
      if (sql.includes("FROM staged_upload_rows")) return { rows };
      if (sql.includes("RETURNING *")) return { rows: [uploadRow({ status: "persisted" })] };
      return { rows: [] };
    });
    query.mockResolvedValue({ rows: [] });
  }

  it("scope {Jawa Timur}: an upload with a Jawa Barat row -> 403 REGION_SCOPE in Indonesian, rollback, no payment INSERT", async () => {
    confirmClient([scopedStagedRow(1, SURABAYA), scopedStagedRow(2, BANDUNG)]);

    await expect(confirmUpload("up-1", scopedOperator)).rejects.toMatchObject({
      statusCode: 403,
      message: "Anda tidak memiliki akses untuk wilayah: Kota Bandung",
      details: { code: "REGION_SCOPE", regionIds: [BANDUNG] },
    });
    expect(wroteAnything()).toBe(false);
    expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO payments"))).toBe(false);
    expect(clientQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(clientQuery).not.toHaveBeenCalledWith("COMMIT");
  });

  it("the same upload with only Jawa Timur regencies succeeds (province row expands to regencies)", async () => {
    confirmClient([scopedStagedRow(1, SURABAYA), scopedStagedRow(2, MALANG)]);

    await expect(confirmUpload("up-1", scopedOperator)).resolves.toMatchObject({ status: "persisted" });
    const inserts = clientQuery.mock.calls.filter(([sql]) => String(sql).includes("INSERT INTO payments"));
    expect(inserts.map(([, params]) => (params as unknown[])[0])).toEqual([SURABAYA, MALANG]);
    expect(clientQuery).toHaveBeenCalledWith("COMMIT");
  });

  it("a scoped operator with zero staged rows -> 403 (no vacuous pass)", async () => {
    confirmClient([]);
    await expect(confirmUpload("up-1", scopedOperator)).rejects.toMatchObject({ statusCode: 403 });
    expect(wroteAnything()).toBe(false);
  });

  it.each(["persisted", "cancelled"])(
    "an out-of-scope upload already %s -> 404 (visibility check precedes the status branches)",
    async (status) => {
      confirmClient([scopedStagedRow(1, BANDUNG)], { visible: false, status, createdBy: "someone-else" });
      await expect(confirmUpload("up-1", scopedOperator)).rejects.toMatchObject({ statusCode: 404 });
      expect(wroteAnything()).toBe(false);
    }
  );

  it("admin is unaffected: no scope queries, out-of-province rows persist", async () => {
    confirmClient([scopedStagedRow(1, SURABAYA), scopedStagedRow(2, BANDUNG)]);
    await expect(confirmUpload("up-1", admin)).resolves.toMatchObject({ status: "persisted" });
    expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes("user_region_scopes"))).toBe(false);
  });

  it("an operator with no scope rows is unaffected", async () => {
    confirmClient([scopedStagedRow(1, SURABAYA), scopedStagedRow(2, BANDUNG)]);
    await expect(confirmUpload("up-1", operator)).resolves.toMatchObject({ status: "persisted" });
  });

  it("a JWT regionIds claim without DB rows grants nothing extra (still unrestricted, not narrowed to the claim)", async () => {
    confirmClient([scopedStagedRow(1, BANDUNG)]);
    await expect(confirmUpload("up-1", { ...operator, regionIds: [SURABAYA] })).resolves.toMatchObject({ status: "persisted" });
  });

  it("a claim with DB rows only narrows: {Jawa Timur} rows + {Surabaya} claim rejects a Malang row", async () => {
    confirmClient([scopedStagedRow(1, MALANG)]);
    await expect(confirmUpload("up-1", { ...scopedOperator, regionIds: [SURABAYA] })).rejects.toMatchObject({
      statusCode: 403,
      details: { code: "REGION_SCOPE", regionIds: [MALANG] },
    });
  });
});

describe("cancelUpload: only an admin or the creator", () => {
  function cancelClient(options: { visible: boolean; createdBy: string; status?: string }) {
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params, options.visible);
      if (scoped) return scoped;
      if (sql.startsWith("SELECT * FROM uploads")) {
        return { rows: [uploadRow({ created_by: options.createdBy, status: options.status ?? "awaiting_confirmation" })] };
      }
      if (sql.includes("RETURNING *")) return { rows: [uploadRow({ status: "cancelled" })] };
      return { rows: [] };
    });
  }

  it("a scoped non-creator on a visible upload -> 403", async () => {
    cancelClient({ visible: true, createdBy: "operator-other" });
    await expect(cancelUpload("up-1", scopedOperator)).rejects.toMatchObject({ statusCode: 403 });
    expect(wroteAnything()).toBe(false);
  });

  it("an unscoped operator who is not the creator -> 403 with the same message, nothing written", async () => {
    cancelClient({ visible: true, createdBy: "someone-else" });
    await expect(cancelUpload("up-1", operator)).rejects.toMatchObject({
      statusCode: 403,
      message: "Hanya pengunggah atau admin yang dapat membatalkan unggahan ini",
    });
    expect(wroteAnything()).toBe(false);
    expect(clientQuery).toHaveBeenCalledWith("ROLLBACK");
  });

  it("the denial precedes the status early-returns (an already cancelled / persisted upload is not revealed)", async () => {
    for (const status of ["cancelled", "persisted"]) {
      cancelClient({ visible: true, createdBy: "someone-else", status });
      await expect(cancelUpload("up-1", operator)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(wroteAnything()).toBe(false);
  });

  it("the unscoped creator may cancel their own upload", async () => {
    cancelClient({ visible: true, createdBy: "operator-1" });
    await expect(cancelUpload("up-1", operator)).resolves.toMatchObject({ status: "cancelled" });
    const update = clientQuery.mock.calls.find(([sql]) => String(sql).includes("UPDATE uploads")) as [string, unknown[]];
    expect(update[1]).toEqual(["up-1", "operator-1"]);
  });

  it("an out-of-scope upload -> 404 even when already cancelled", async () => {
    cancelClient({ visible: false, createdBy: "operator-other", status: "cancelled" });
    await expect(cancelUpload("up-1", scopedOperator)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("the scoped creator may cancel", async () => {
    cancelClient({ visible: true, createdBy: "op-jatim" });
    await expect(cancelUpload("up-1", scopedOperator)).resolves.toMatchObject({ status: "cancelled" });
  });

  it("an admin may cancel anyone's upload, with no scope queries", async () => {
    cancelClient({ visible: false, createdBy: "someone" });
    await expect(cancelUpload("up-1", admin)).resolves.toMatchObject({ status: "cancelled" });
    expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes("user_region_scopes"))).toBe(false);
  });
});

describe("list/get/rows visibility", () => {
  it("listUploads applies the visibility predicate for a scoped operator", async () => {
    query.mockImplementation(async (sql: string, params?: unknown[]) => scopeAnswer(sql, params) ?? { rows: [] });
    await listUploads(scopedOperator);
    const listCall = query.mock.calls.find(([sql]) => String(sql).includes("FROM uploads u")) as [string, unknown[]];
    expect(listCall[0]).toContain("u.created_by = $1");
    expect(listCall[0]).toContain("scope_s.region_id IS NULL");
    expect(listCall[1][0]).toBe("op-jatim");
    expect([...(listCall[1][1] as string[])].sort()).toEqual([JATIM, MALANG, SURABAYA].sort());
  });

  it("getUpload of an out-of-scope upload returns undefined (controller answers 404)", async () => {
    query.mockImplementation(async (sql: string, params?: unknown[]) => scopeAnswer(sql, params) ?? { rows: [] });
    await expect(getUpload("up-9", scopedOperator)).resolves.toBeUndefined();
    const getCall = query.mock.calls.find(([sql]) => String(sql).includes("WHERE u.id = $1")) as [string, unknown[]];
    expect(getCall[0]).toContain("u.created_by = $2");
    expect(getCall[1][0]).toBe("up-9");
  });

  it("getUploadRows of an out-of-scope upload -> 404 without reading rows", async () => {
    query.mockImplementation(async (sql: string, params?: unknown[]) => scopeAnswer(sql, params, false) ?? { rows: [] });
    await expect(getUploadRows("up-9", 1, 50, scopedOperator)).rejects.toMatchObject({ statusCode: 404 });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("COUNT(*)::int AS total FROM staged_upload_rows"))).toBe(false);
  });
});

describe("updateUploadRow region scope", () => {
  function rowClient(currentRegion: string | null, visible = true) {
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params, visible);
      if (scoped) return scoped;
      if (sql.includes("FROM staged_upload_rows") && sql.includes("FOR UPDATE")) {
        return { rows: [scopedStagedRow(1, currentRegion)] };
      }
      if (sql.includes("UPDATE staged_upload_rows")) return { rows: [scopedStagedRow(1, SURABAYA)] };
      return { rows: [] };
    });
  }

  function validated(regionId: string | null) {
    vi.mocked(validateUploadRow).mockReturnValue({
      regionId,
      regionLevel: regionId ? 2 : null,
      regionCode: null,
      regionName: null,
      provinceRegionId: null,
      period: "2026-07",
      grossAmount: 1000,
      shareAmount: 150,
      netAmount: 850,
      targetAmount: null,
      findings: [],
    } as never);
  }

  it("ignores a NULL current region and accepts an in-scope patched region", async () => {
    rowClient(null);
    validated(SURABAYA);
    await expect(updateUploadRow("up-1", "row-1", { codeBps: "3578" }, scopedOperator)).resolves.toMatchObject({ rowId: "row-1" });
  });

  it("rejects a patched region outside the scope with 403", async () => {
    rowClient(null);
    validated(BANDUNG);
    await expect(updateUploadRow("up-1", "row-1", { codeBps: "3273" }, scopedOperator)).rejects.toMatchObject({
      statusCode: 403,
      details: { code: "REGION_SCOPE" },
    });
    expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes("UPDATE staged_upload_rows"))).toBe(false);
  });

  it("requires the patched region to resolve (non-null) for a scoped operator", async () => {
    rowClient(null);
    validated(null);
    await expect(updateUploadRow("up-1", "row-1", { codeBps: "9999" }, scopedOperator)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects editing a row whose current region is outside the scope", async () => {
    rowClient(BANDUNG);
    validated(SURABAYA);
    await expect(updateUploadRow("up-1", "row-1", { codeBps: "3578" }, scopedOperator)).rejects.toMatchObject({ statusCode: 403 });
    expect(validateUploadRow).not.toHaveBeenCalled();
  });

  it("an upload not visible to the scoped operator -> 404", async () => {
    rowClient(SURABAYA, false);
    validated(SURABAYA);
    await expect(updateUploadRow("up-1", "row-1", {}, scopedOperator)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("an unscoped operator may still save an unresolved row", async () => {
    rowClient(null);
    validated(null);
    await expect(updateUploadRow("up-1", "row-1", {}, operator)).resolves.toMatchObject({ rowId: "row-1" });
  });
});

describe("region alias scope", () => {
  it("alias create for an out-of-scope region -> 403 and no INSERT", async () => {
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params);
      if (scoped) return scoped;
      if (sql.includes("FROM regions WHERE id::text = $1 OR code_bps = $1")) {
        return { rows: [{ id: BANDUNG, level: 2, parent_id: JABAR }] };
      }
      return { rows: [] };
    });
    await expect(createRegionAlias({ alias: "Bdg", regionId: BANDUNG }, scopedOperator)).rejects.toMatchObject({
      statusCode: 403,
      message: "Anda tidak memiliki akses untuk wilayah: Kota Bandung",
    });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO region_aliases"))).toBe(false);
  });
});

describe("updateRegionAlias hardening", () => {
  function mockAlias(updateImpl?: () => Promise<unknown>) {
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      const scoped = scopeAnswer(sql, params);
      if (scoped) return scoped;
      if (sql.includes("FROM region_aliases WHERE id = $1")) {
        return { rows: [{ id: "al-1", alias: "Old", region_id: BANDUNG }] };
      }
      if (sql.includes("FROM regions WHERE id::text = $1 OR code_bps = $1")) {
        return { rows: [{ id: BANDUNG, level: 2, parent_id: JABAR }] };
      }
      if (sql.includes("UPDATE region_aliases") && updateImpl) return updateImpl();
      if (sql.includes("UPDATE region_aliases")) {
        return { rows: [{ id: "al-1", alias: params?.[1], normalized_alias: params?.[2], region_id: BANDUNG, active: true }] };
      }
      return { rows: [] };
    });
  }

  it.each([["   "], ["a".repeat(201)]])("rejects invalid alias with 400", async (alias) => {
    mockAlias();
    await expect(updateRegionAlias("al-1", { alias }, admin)).rejects.toMatchObject({ statusCode: 400 });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("UPDATE region_aliases"))).toBe(false);
  });

  it("rejects an alias with no normalisable characters with 400", async () => {
    mockAlias();
    await expect(updateRegionAlias("al-1", { alias: "!!!" }, admin)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("writes trimmed alias and normalised alias", async () => {
    mockAlias();
    await updateRegionAlias("al-1", { alias: "  Kota  Bdg " }, admin);
    const call = query.mock.calls.find(([sql]) => String(sql).includes("UPDATE region_aliases"));
    expect(call?.[1]?.[1]).toBe("Kota  Bdg");
    expect(call?.[1]?.[2]).toBe(normalizeAlias("Kota  Bdg"));
  });

  it("maps 23505 on region_aliases_scope_idx to 409", async () => {
    mockAlias(async () => {
      throw Object.assign(new Error("dup"), { code: "23505", constraint: "region_aliases_scope_idx" });
    });
    await expect(updateRegionAlias("al-1", { alias: "Bdg" }, admin)).rejects.toMatchObject({
      statusCode: 409,
      message: "Alias sudah ada dalam cakupan ini",
    });
  });

  it("rethrows other pg errors", async () => {
    const boom = Object.assign(new Error("other"), { code: "23505", constraint: "something_else" });
    mockAlias(async () => {
      throw boom;
    });
    await expect(updateRegionAlias("al-1", { alias: "Bdg" }, admin)).rejects.toBe(boom);
  });

  it("keeps 404 for unknown ids", async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(updateRegionAlias("nope", { alias: "x" }, admin)).rejects.toMatchObject({ statusCode: 404 });
  });
});
