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
