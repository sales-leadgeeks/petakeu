import { beforeEach, describe, expect, it } from "vitest";
import { getResponse } from "msw";

import { handlers } from "../handlers";
import { mockAuthorization } from "../identity";
import { __resetReportTemplatesForTests } from "../report-template-handlers";

const ORIGIN = window.location.origin;

const adminAuth = { Authorization: mockAuthorization({ sub: "admin-e2e", role: "admin" }), "Content-Type": "application/json" };
const operatorAuth = { Authorization: mockAuthorization({ sub: "operator-1", role: "operator" }), "Content-Type": "application/json" };
const viewerAuth = { Authorization: mockAuthorization({ sub: "viewer-1", role: "viewer" }) };

async function call(path: string, init?: RequestInit) {
  const response = await getResponse(handlers, new Request(`${ORIGIN}${path}`, init));
  if (!response) throw new Error(`No MSW handler for ${path}`);
  return response;
}

const input = {
  name: "Laporan Triwulan",
  description: "Untuk pimpinan",
  layout: [{ id: "s1", type: "executive-summary", title: "Ringkasan Eksekutif" }],
  branding: { instansiName: "BPKAD", pejabatName: "Budi", pejabatNIP: "1980", includeAnnexes: false }
};

describe("MSW report-template handlers", () => {
  beforeEach(() => __resetReportTemplatesForTests());

  it.each(["/api", "/api/v1"])("%s supports create, list, get, update and delete", async (prefix) => {
    const created = await call(`${prefix}/report-templates`, { method: "POST", headers: adminAuth, body: JSON.stringify(input) });
    expect(created.status).toBe(201);
    const { data: template } = (await created.json()) as { data: { id: string; name: string; createdBy: string; layout: unknown[] } };
    expect(template).toMatchObject({ name: "Laporan Triwulan", createdBy: "admin-e2e", layout: input.layout });

    const list = (await (await call(`${prefix}/report-templates`, { headers: operatorAuth })).json()) as { data: Array<{ id: string }> };
    expect(list.data.map((item) => item.id)).toContain(template.id);

    const fetched = await call(`${prefix}/report-templates/${template.id}`, { headers: operatorAuth });
    expect(fetched.status).toBe(200);

    const updated = await call(`${prefix}/report-templates/${template.id}`, {
      method: "PUT",
      headers: adminAuth,
      body: JSON.stringify({ ...input, name: "Laporan Triwulan II" })
    });
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as { data: { name: string } }).data.name).toBe("Laporan Triwulan II");

    const deleted = await call(`${prefix}/report-templates/${template.id}`, { method: "DELETE", headers: adminAuth });
    expect(deleted.status).toBe(204);
    expect((await call(`${prefix}/report-templates/${template.id}`, { headers: operatorAuth })).status).toBe(404);
  });

  it("answers 409 for a case-insensitive duplicate name on create and update", async () => {
    expect((await call("/api/report-templates", { method: "POST", headers: adminAuth, body: JSON.stringify(input) })).status).toBe(201);
    const clash = await call("/api/report-templates", {
      method: "POST",
      headers: adminAuth,
      body: JSON.stringify({ ...input, name: "laporan triwulan" })
    });
    expect(clash.status).toBe(409);
    expect(((await clash.json()) as { code: string }).code).toBe("REPORT_TEMPLATE_DUPLICATE");

    const other = (await (
      await call("/api/report-templates", { method: "POST", headers: adminAuth, body: JSON.stringify({ ...input, name: "Lain" }) })
    ).json()) as { data: { id: string } };
    const renameClash = await call(`/api/report-templates/${other.data.id}`, {
      method: "PUT",
      headers: adminAuth,
      body: JSON.stringify({ ...input, name: "LAPORAN TRIWULAN" })
    });
    expect(renameClash.status).toBe(409);
  });

  it("enforces operator+ read and admin-only writes", async () => {
    expect((await call("/api/report-templates", { headers: viewerAuth })).status).toBe(403);
    expect((await call("/api/report-templates", { method: "POST", headers: operatorAuth, body: JSON.stringify(input) })).status).toBe(403);
  });

  it("rejects invalid input with 400", async () => {
    const response = await call("/api/report-templates", { method: "POST", headers: adminAuth, body: JSON.stringify({ ...input, name: "  " }) });
    expect(response.status).toBe(400);
  });
});

describe("MSW meta health handler", () => {
  it.each(["/api/meta/health", "/api/v1/meta/health"])("%s returns a healthy { data } envelope without details", async (path) => {
    const response = await call(path, { headers: viewerAuth });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { status: string; checks: Record<string, Record<string, unknown>> } };
    expect(body.data.status).toBe("healthy");
    expect(Object.values(body.data.checks).every((check) => !("details" in check))).toBe(true);
  });
});
