import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  assertRegionsInScope,
  assertUploadRegionsInScope,
  buildScopeFilter,
  clearScopeCache,
  getUserScope,
  getUserScopeById,
  invalidateUserScope,
  isUploadVisible,
  scopeActorFromUser,
  scopeFilterSql,
} from "./scope-service";
import { logAudit } from "./audit-service";

const { query, clientQuery, release } = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
}));

vi.mock("../db/postgres", () => ({
  getPgPool: () => ({ query, connect: async () => ({ query: clientQuery, release }) }),
}));
vi.mock("./audit-service", () => ({ logAudit: vi.fn().mockResolvedValue(undefined) }));

const JATIM = "00000000-0000-4000-8000-000000000035";
const SURABAYA = "00000000-0000-4000-8000-000000003578";
const MALANG = "00000000-0000-4000-8000-000000003507";
const JABAR = "00000000-0000-4000-8000-000000000032";
const BANDUNG = "00000000-0000-4000-8000-000000003273";

const TREE: Record<string, { name: string; parent: string | null }> = {
  [JATIM]: { name: "Jawa Timur", parent: null },
  [SURABAYA]: { name: "Kota Surabaya", parent: JATIM },
  [MALANG]: { name: "Kabupaten Malang", parent: JATIM },
  [JABAR]: { name: "Jawa Barat", parent: null },
  [BANDUNG]: { name: "Kota Bandung", parent: JABAR },
};

function expand(ids: string[]): string[] {
  const out = new Set(ids.filter((id) => id in TREE));
  for (const [id, region] of Object.entries(TREE)) {
    if (region.parent && out.has(region.parent)) out.add(id);
  }
  return [...out];
}

let scopeRows: Record<string, string[]> = {};

function answer(sql: string, params: unknown[] = []): { rows: unknown[] } {
  if (sql.includes("FROM user_region_scopes WHERE user_sub")) {
    return { rows: (scopeRows[String(params[0])] ?? []).map((region_id) => ({ region_id })) };
  }
  if (sql.includes("WITH RECURSIVE scope_tree")) {
    return { rows: expand(params[0] as string[]).map((id) => ({ id })) };
  }
  if (sql.includes("SELECT id::text AS id, name FROM regions")) {
    return { rows: (params[0] as string[]).map((id) => ({ id, name: TREE[id]?.name ?? id })) };
  }
  return { rows: [] };
}

beforeEach(() => {
  query.mockReset();
  clientQuery.mockReset();
  release.mockReset();
  vi.mocked(logAudit).mockClear();
  clearScopeCache();
  scopeRows = { "op-jatim": [JATIM] };
  query.mockImplementation(async (sql: string, params?: unknown[]) => answer(sql, params));
});

describe("getUserScope", () => {
  it("admin is unrestricted without touching the database", async () => {
    await expect(getUserScope({ id: "admin-1", role: "admin" })).resolves.toEqual({ unrestricted: true, regionIds: [], provinceIds: [] });
    expect(query).not.toHaveBeenCalled();
  });

  it("an operator with zero DB rows is unrestricted", async () => {
    await expect(getUserScope({ id: "op-new", role: "operator" })).resolves.toEqual({ unrestricted: true, regionIds: [], provinceIds: [] });
  });

  it("a province row expands to the province and its regencies", async () => {
    const scope = await getUserScope({ id: "op-jatim", role: "operator" });
    expect(scope.unrestricted).toBe(false);
    expect(scope.regionIds).toEqual([JATIM, MALANG, SURABAYA].sort());
  });

  it("caches per actor for 30 s and re-reads after invalidateUserScope", async () => {
    await getUserScope({ id: "op-jatim", role: "operator" });
    await getUserScope({ id: "op-jatim", role: "operator" });
    const reads = () => query.mock.calls.filter(([sql]) => String(sql).includes("FROM user_region_scopes")).length;
    expect(reads()).toBe(1);
    invalidateUserScope("op-jatim");
    await getUserScope({ id: "op-jatim", role: "operator" });
    expect(reads()).toBe(2);
  });

  it("getUserScopeById reads DB rows only (no claim) and treats a missing uploader as unrestricted", async () => {
    await expect(getUserScopeById("op-jatim")).resolves.toMatchObject({ unrestricted: false });
    await expect(getUserScopeById(null)).resolves.toEqual({ unrestricted: true, regionIds: [], provinceIds: [] });
  });
});

describe("assertRegionsInScope", () => {
  const scoped = { id: "op-jatim", role: "operator" as const };

  it("passes for in-scope regencies", async () => {
    await expect(assertRegionsInScope(scoped, [SURABAYA, MALANG])).resolves.toBeUndefined();
  });

  it("throws 403 REGION_SCOPE naming the out-of-scope regions", async () => {
    await expect(assertRegionsInScope(scoped, [SURABAYA, BANDUNG])).rejects.toMatchObject({
      statusCode: 403,
      message: "Anda tidak memiliki akses untuk wilayah: Kota Bandung",
      details: { code: "REGION_SCOPE", regionIds: [BANDUNG] },
    });
  });

  it("does not allow a vacuous pass: an empty list throws for a scoped user", async () => {
    await expect(assertRegionsInScope(scoped, [])).rejects.toMatchObject({ statusCode: 403, details: { code: "REGION_SCOPE" } });
  });

  it("is a no-op for admin and for unscoped operators (even with an empty list)", async () => {
    await expect(assertRegionsInScope({ id: "admin-1", role: "admin" }, [])).resolves.toBeUndefined();
    await expect(assertRegionsInScope({ id: "op-new", role: "operator" }, [BANDUNG])).resolves.toBeUndefined();
  });
});

describe("scopeFilterSql / buildScopeFilter / isUploadVisible", () => {
  it("returns an empty clause when unrestricted", () => {
    expect(scopeFilterSql("x", { unrestricted: true, regionIds: [], provinceIds: [] }, "u", 1)).toEqual({ clause: "", params: [] });
  });

  it("numbers placeholders from firstParamIndex and encodes the visibility rule", () => {
    const { clause, params } = scopeFilterSql("op-jatim", { unrestricted: false, regionIds: [SURABAYA], provinceIds: [] }, "up", 3);
    expect(clause).toContain("up.created_by = $3");
    expect(clause).toContain("ANY($4::uuid[])");
    expect(clause).toContain("EXISTS (SELECT 1 FROM staged_upload_rows scope_s WHERE scope_s.upload_id = up.id)");
    expect(clause).toContain("scope_s.region_id IS NULL");
    expect(params).toEqual(["op-jatim", [SURABAYA]]);
  });

  it("buildScopeFilter is undefined for admins and a filter builder for scoped operators", async () => {
    await expect(buildScopeFilter({ id: "admin-1", role: "admin" })).resolves.toBeUndefined();
    const filter = await buildScopeFilter({ id: "op-jatim", role: "operator" });
    expect(filter?.("u", 5).clause).toContain("u.created_by = $5");
  });

  it("isUploadVisible short-circuits for unrestricted actors and queries the predicate otherwise", async () => {
    const client = { query: vi.fn(async (sql: string, params?: unknown[]) => (sql.includes("SELECT EXISTS") ? { rows: [{ visible: false }] } : answer(sql, params))) };
    await expect(isUploadVisible(client as never, "up-1", { id: "admin-1", role: "admin" })).resolves.toBe(true);
    expect(client.query).not.toHaveBeenCalled();
    await expect(isUploadVisible(client as never, "up-1", { id: "op-jatim", role: "operator" })).resolves.toBe(false);
    const call = client.query.mock.calls.find(([sql]) => String(sql).includes("SELECT EXISTS")) as unknown as [string, unknown[]];
    expect(call[1][0]).toBe("up-1");
    expect(call[1][1]).toBe("op-jatim");
  });
});

describe("assertUploadRegionsInScope (approval submit/review)", () => {
  function client(rows: Array<{ region_id: string | null; row_count: number }>, visible = true) {
    return { query: vi.fn(async (sql: string, params?: unknown[]) => (
      sql.includes("GROUP BY region_id") ? { rows } : sql.includes("SELECT EXISTS(SELECT 1 FROM uploads") ? { rows: [{ visible }] } : answer(sql, params))) };
  }
  const scoped = { id: "op-jatim", role: "operator" as const };

  it("denies a scoped operator when the upload has zero staged rows (legacy parsed upload)", async () => {
    await expect(assertUploadRegionsInScope(client([]) as never, "up-1", scoped)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("does not name the regions of an upload that the operator may not see", async () => {
    await expect(assertUploadRegionsInScope(client([{ region_id: BANDUNG, row_count: 1 }], false) as never, "up-1", scoped)).rejects.toMatchObject({ statusCode: 404, details: undefined });
  });

  it("denies when a staged row is unresolved and passes for in-scope rows", async () => {
    await expect(
      assertUploadRegionsInScope(client([{ region_id: null, row_count: 1 }, { region_id: SURABAYA, row_count: 2 }]) as never, "up-1", scoped)
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(assertUploadRegionsInScope(client([{ region_id: SURABAYA, row_count: 2 }]) as never, "up-1", scoped)).resolves.toBeUndefined();
  });

  it("is a no-op for admin", async () => {
    const c = client([]);
    await expect(assertUploadRegionsInScope(c as never, "up-1", { id: "a", role: "admin" })).resolves.toBeUndefined();
    expect(c.query).not.toHaveBeenCalled();
  });
});

describe("scopeActorFromUser", () => {
  it("copies sub, role and a usable e-mail; rejects a missing identity", () => {
    expect(scopeActorFromUser({ sub: "op", role: "operator", email: "op@contoh.go.id" })).toEqual({ id: "op", role: "operator", email: "op@contoh.go.id" });
    expect(scopeActorFromUser({ sub: "op", role: "operator" })).toEqual({ id: "op", role: "operator" });
    expect(() => scopeActorFromUser(undefined)).toThrow();
  });
});
