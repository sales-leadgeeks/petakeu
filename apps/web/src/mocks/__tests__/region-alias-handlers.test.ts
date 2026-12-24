import { describe, expect, it } from "vitest";
import { getResponse } from "msw";

import { handlers } from "../handlers";
import { mockAuthorization } from "../identity";

const ORIGIN = window.location.origin;

const adminAuth = { Authorization: mockAuthorization({ sub: "admin-e2e", role: "admin" }), "Content-Type": "application/json" };
const operatorAuth = { Authorization: mockAuthorization({ sub: "operator-demo", role: "operator" }), "Content-Type": "application/json" };

type AliasBody = { data: { aliasId: string; alias: string; active: boolean } };
type AliasListBody = { data: Array<{ aliasId: string; alias: string; active: boolean }> };

async function call(path: string, init?: RequestInit) {
  const response = await getResponse(handlers, new Request(`${ORIGIN}${path}`, init));
  if (!response) throw new Error(`No MSW handler for ${path}`);
  return response;
}

describe("MSW region-alias handlers", () => {
  it.each(["/api", "/api/v1"])("%s lists seeded aliases and filters by active", async (prefix) => {
    const all = (await (await call(`${prefix}/region-aliases`)).json()) as AliasListBody;
    expect(all.data.map((item) => item.aliasId)).toEqual(expect.arrayContaining(["alias-sby", "alias-bdg", "alias-mks"]));
    const active = (await (await call(`${prefix}/region-aliases?active=true`)).json()) as AliasListBody;
    expect(active.data.every((item) => item.active)).toBe(true);
    expect(active.data.some((item) => item.aliasId === "alias-mks")).toBe(false);
  });

  it("PATCH and DELETE are admin-only", async () => {
    const patch = await call("/api/region-aliases/alias-sby", { method: "PATCH", headers: operatorAuth, body: JSON.stringify({ alias: "X" }) });
    expect(patch.status).toBe(403);
    expect((await call("/api/v1/region-aliases/alias-sby", { method: "DELETE", headers: operatorAuth })).status).toBe(403);
  });

  it("renames, rejects duplicates with 409, deactivates and reactivates", async () => {
    const renamed = await call("/api/region-aliases/alias-bdg", { method: "PATCH", headers: adminAuth, body: JSON.stringify({ alias: "Kodya Bdg" }) });
    expect(((await renamed.json()) as AliasBody).data.alias).toBe("Kodya Bdg");

    // Uniqueness is per normalised alias within the same parent region (mirrors region_aliases_scope_idx).
    const created = await call("/api/region-aliases", { method: "POST", headers: adminAuth, body: JSON.stringify({ alias: "Bandung Kota", regionId: "city-bandung" }) });
    expect(created.status).toBe(201);
    const conflict = await call("/api/region-aliases/alias-bdg", { method: "PATCH", headers: adminAuth, body: JSON.stringify({ alias: "bandung-kota" }) });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toBe("Alias sudah ada dalam cakupan ini");

    const deleted = await call("/api/v1/region-aliases/alias-bdg", { method: "DELETE", headers: adminAuth });
    expect(((await deleted.json()) as AliasBody).data.active).toBe(false);
    const restored = await call("/api/region-aliases/alias-bdg", { method: "PATCH", headers: adminAuth, body: JSON.stringify({ active: true, alias: "Kodya Bandung" }) });
    expect(((await restored.json()) as AliasBody).data).toMatchObject({ alias: "Kodya Bandung", active: true });

    expect((await call("/api/region-aliases/missing", { method: "DELETE", headers: adminAuth })).status).toBe(404);
  });
});
