import { describe, expect, it } from "vitest";
import { getResponse } from "msw";

import { handlers } from "../handlers";
import { mockAuthorization } from "../identity";

const ORIGIN = window.location.origin;

const adminAuth = { Authorization: mockAuthorization({ sub: "admin-e2e", role: "admin" }) };
const scopedAuth = { Authorization: mockAuthorization({ sub: "operator-jatim", role: "operator" }) };

async function call(path: string, init?: RequestInit) {
  const response = await getResponse(handlers, new Request(`${ORIGIN}${path}`, init));
  if (!response) throw new Error(`No MSW handler for ${path}`);
  return response;
}

describe("MSW region-scope handlers", () => {
  it.each(["/api/me", "/api/v1/me"])("%s returns the seeded scope of a scoped operator", async (path) => {
    const response = await call(path, { headers: scopedAuth });
    const body = (await response.json()) as { data: { sub: string; scope: { unrestricted: boolean; regionIds: string[]; regions: Array<{ name: string }> } } };
    expect(body.data.sub).toBe("operator-jatim");
    expect(body.data.scope.unrestricted).toBe(false);
    expect(body.data.scope.regionIds).toEqual(expect.arrayContaining(["prov-35", "city-surabaya"]));
    expect(body.data.scope.regions.map((region) => region.name)).toEqual(["Jawa Timur"]);
  });

  it("user administration is admin-only", async () => {
    expect((await call("/api/users", { headers: scopedAuth })).status).toBe(403);
    expect(
      (await call("/api/users/operator-demo/regions", { method: "PUT", headers: scopedAuth, body: JSON.stringify({ regionIds: [] }) })).status
    ).toBe(403);
  });

  it("changed regions show up in the list and in the account's own scope", async () => {
    const put = await call("/api/v1/users/operator-demo/regions", {
      method: "PUT",
      headers: { ...adminAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ regionIds: ["prov-32"] })
    });
    expect(put.status).toBe(200);
    const list = (await (await call("/api/users", { headers: adminAuth })).json()) as { data: Array<{ id: string; regions: Array<{ name: string }> }> };
    expect(list.data.find((user) => user.id === "operator-demo")).toMatchObject({ regions: [{ name: "Jawa Barat" }] });
    const me = (await (await call("/api/me", { headers: { Authorization: mockAuthorization({ sub: "operator-demo", role: "operator" }) } })).json()) as { data: { scope: { unrestricted: boolean } } };
    expect(me.data.scope.unrestricted).toBe(false);
  });
});
