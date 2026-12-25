import express, { json } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { reportTemplateService } from "../../services/report-template-service";
import { errorHandler } from "../../utils/error-handler";

import { reportTemplateRouter } from "./report-templates";

import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type { NextFunction, Request, Response } from "express";
import type { ReportTemplate } from "../../types/report-template";

vi.mock("../../middleware/auth", async () => {
  const actual = await vi.importActual<typeof import("../../middleware/auth")>("../../middleware/auth");
  return {
    ...actual,
    // Tests inject the decoded identity directly; role checks stay real.
    requireAuth: (req: Request, _res: Response, next: NextFunction) => {
      const header = req.headers["x-test-user"];
      if (typeof header === "string") {
        req.user = JSON.parse(header) as Request["user"];
      }
      next();
    },
  };
});

vi.mock("../../services/report-template-service", () => ({
  reportTemplateService: {
    listReportTemplates: vi.fn(),
    getReportTemplate: vi.fn(),
    createReportTemplate: vi.fn(),
    updateReportTemplate: vi.fn(),
    deleteReportTemplate: vi.fn(),
  },
}));

const TEMPLATE_ID = "33333333-3333-4333-8333-333333333333";
const body = {
  name: "  Laporan Bulanan ",
  description: null,
  layout: [{ id: "s-1", type: "executive-summary", title: "Ringkasan Eksekutif" }],
  branding: { documentTitle: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", instansiName: "BPKAD", pejabatName: "", pejabatNIP: "", includeAnnexes: false },
};
const template: ReportTemplate = {
  id: TEMPLATE_ID,
  name: "Laporan Bulanan",
  description: null,
  layout: body.layout as ReportTemplate["layout"],
  branding: body.branding,
  isDefault: false,
  createdBy: "admin-1",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(json());
  app.use("/api/report-templates", reportTemplateRouter);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  for (const fn of Object.values(reportTemplateService)) {
    vi.mocked(fn).mockReset();
  }
});

function as(role: string, sub = `${role}-1`) {
  return { "x-test-user": JSON.stringify({ sub, role }), "content-type": "application/json" };
}

function send(method: string, path: string, role: string, payload?: unknown) {
  return fetch(`${baseUrl}/api/report-templates${path}`, {
    method,
    headers: as(role),
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

describe("report-templates routes", () => {
  it("forbids viewers and the public role from reading", async () => {
    const viewerList = await send("GET", "/", "viewer");
    const viewerGet = await send("GET", `/${TEMPLATE_ID}`, "viewer");
    const publicList = await send("GET", "/", "public");

    expect(viewerList.status).toBe(403);
    expect(viewerGet.status).toBe(403);
    expect(publicList.status).toBe(403);
    expect(reportTemplateService.listReportTemplates).not.toHaveBeenCalled();
  });

  it("lets operators list and get templates (200)", async () => {
    vi.mocked(reportTemplateService.listReportTemplates).mockResolvedValue([template]);
    vi.mocked(reportTemplateService.getReportTemplate).mockResolvedValue(template);

    const list = await send("GET", "/", "operator");
    const one = await send("GET", `/${TEMPLATE_ID}`, "operator");

    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ data: [template] });
    expect(one.status).toBe(200);
    expect(reportTemplateService.getReportTemplate).toHaveBeenCalledWith(TEMPLATE_ID);
  });

  it("forbids operators from writing (403)", async () => {
    const created = await send("POST", "/", "operator", body);
    const updated = await send("PUT", `/${TEMPLATE_ID}`, "operator", body);
    const deleted = await send("DELETE", `/${TEMPLATE_ID}`, "operator");

    expect([created.status, updated.status, deleted.status]).toEqual([403, 403, 403]);
    expect(reportTemplateService.createReportTemplate).not.toHaveBeenCalled();
    expect(reportTemplateService.updateReportTemplate).not.toHaveBeenCalled();
    expect(reportTemplateService.deleteReportTemplate).not.toHaveBeenCalled();
  });

  it("lets admins create (201), update (200) and delete (204)", async () => {
    vi.mocked(reportTemplateService.createReportTemplate).mockResolvedValue(template);
    vi.mocked(reportTemplateService.updateReportTemplate).mockResolvedValue(template);
    vi.mocked(reportTemplateService.deleteReportTemplate).mockResolvedValue(undefined);

    const created = await send("POST", "/", "admin", body);
    const updated = await send("PUT", `/${TEMPLATE_ID}`, "admin", body);
    const deleted = await send("DELETE", `/${TEMPLATE_ID}`, "admin");

    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ data: template });
    expect(updated.status).toBe(200);
    expect(deleted.status).toBe(204);
    const expectedInput = { ...body, name: "Laporan Bulanan" };
    expect(reportTemplateService.createReportTemplate).toHaveBeenCalledWith("admin-1", expectedInput);
    expect(reportTemplateService.updateReportTemplate).toHaveBeenCalledWith("admin-1", TEMPLATE_ID, expectedInput);
    expect(reportTemplateService.deleteReportTemplate).toHaveBeenCalledWith(TEMPLATE_ID);
  });

  it("rejects invalid bodies with 400", async () => {
    const cases = [
      { ...body, name: "   " },
      { ...body, name: "a".repeat(81) },
      { ...body, description: "d".repeat(501) },
      { ...body, layout: [{ id: "s-1", type: "bogus", title: "x" }] },
      { ...body, layout: [{ id: "s-1", type: "custom-text", title: "" }] },
      { ...body, layout: [{ id: "s-1", type: "custom-text", title: "t".repeat(121) }] },
      { ...body, layout: Array.from({ length: 41 }, (_, i) => ({ id: `s-${i}`, type: "custom-text", title: "x" })) },
      { ...body, branding: { ...body.branding, includeAnnexes: "yes" } },
      { ...body, branding: { ...body.branding, instansiName: "i".repeat(121) } },
      { name: "x" },
    ];
    for (const payload of cases) {
      const response = await send("POST", "/", "admin", payload);
      expect(response.status, JSON.stringify(payload).slice(0, 120)).toBe(400);
    }
    const put = await send("PUT", `/${TEMPLATE_ID}`, "admin", { ...body, name: "" });
    expect(put.status).toBe(400);
    expect(reportTemplateService.createReportTemplate).not.toHaveBeenCalled();
    expect(reportTemplateService.updateReportTemplate).not.toHaveBeenCalled();
  });

  it("accepts an 80-character name and 40 sections", async () => {
    vi.mocked(reportTemplateService.createReportTemplate).mockResolvedValue(template);

    const response = await send("POST", "/", "admin", {
      ...body,
      name: "a".repeat(80),
      layout: Array.from({ length: 40 }, (_, i) => ({ id: `s-${i}`, type: "custom-text", title: "x" })),
    });

    expect(response.status).toBe(201);
  });

  it("answers 404 for a malformed id", async () => {
    const get = await send("GET", "/not-a-uuid", "operator");
    const put = await send("PUT", "/not-a-uuid", "admin", body);
    const del = await send("DELETE", "/not-a-uuid", "admin");

    expect([get.status, put.status, del.status]).toEqual([404, 404, 404]);
    expect(reportTemplateService.getReportTemplate).not.toHaveBeenCalled();
    expect(reportTemplateService.updateReportTemplate).not.toHaveBeenCalled();
    expect(reportTemplateService.deleteReportTemplate).not.toHaveBeenCalled();
  });
});
