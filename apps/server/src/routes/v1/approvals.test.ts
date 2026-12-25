import express, { json } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { approvalService } from "../../services/approval-service";
import { buildScopeFilter } from "../../services/scope-service";
import { errorHandler } from "../../utils/error-handler";

import { approvalRouter } from "./approvals";

import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type { NextFunction, Request, Response } from "express";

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

vi.mock("../../services/approval-service", async () => {
  const actual = await vi.importActual<typeof import("../../services/approval-service")>(
    "../../services/approval-service"
  );
  return {
    ...actual,
    approvalService: {
      ...actual.approvalService,
      listWorkflows: vi.fn(),
      listFiscalPeriodLocks: vi.fn(),
      getWorkflow: vi.fn(),
      submitUpload: vi.fn(),
      reviewWorkflow: vi.fn(),
      approveWorkflow: vi.fn(),
      publishWorkflow: vi.fn(),
      lockFiscalPeriod: vi.fn(),
      unlockFiscalPeriod: vi.fn(),
    },
  };
});

vi.mock("../../services/scope-service", async () => {
  const actual = await vi.importActual<typeof import("../../services/scope-service")>("../../services/scope-service");
  return { ...actual, buildScopeFilter: vi.fn(), isUploadVisible: vi.fn().mockResolvedValue(true) };
});

const listItem = {
  id: "wf-1",
  uploadId: "up-1",
  period: "2026-07",
  status: "under_review",
  submittedBy: "operator-1",
  submittedAt: "2026-08-01T00:00:00.000Z",
  reviewedBy: null,
  reviewedAt: null,
  reviewNotes: null,
  reviewMetadata: {},
  approvedBy: null,
  approvedAt: null,
  publishedBy: null,
  publishedAt: null,
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
  upload: { filename: "jatim-juli.xlsx", createdBy: "operator-1", rowCount: 38, confirmedAt: null },
};

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(json());
  app.use("/api/approvals", approvalRouter);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.mocked(approvalService.listWorkflows).mockReset();
  vi.mocked(approvalService.listWorkflows).mockResolvedValue({ data: [listItem] as never, total: 1 });
  vi.mocked(approvalService.listFiscalPeriodLocks).mockReset();
  vi.mocked(approvalService.listFiscalPeriodLocks).mockResolvedValue([
    { period: "2026-06", lockedAt: "2026-07-05T00:00:00.000Z", lockedBy: "admin-1", reason: "Tutup buku" },
  ]);
  vi.mocked(approvalService.getWorkflow).mockReset();
  vi.mocked(buildScopeFilter).mockReset();
  vi.mocked(buildScopeFilter).mockResolvedValue(undefined);
});

async function get(path: string, user?: { sub: string; role: string }) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: user ? { "x-test-user": JSON.stringify(user) } : {},
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const viewer = { sub: "viewer-1", role: "viewer" };
const operator = { sub: "operator-1", role: "operator" };
const admin = { sub: "admin-1", role: "admin" };

describe("GET /api/approvals", () => {
  it("returns the list shape for an operator", async () => {
    const { status, body } = await get("/api/approvals", operator);
    expect(status).toBe(200);
    expect(body).toMatchObject({ data: [listItem], total: 1 });
    expect(approvalService.listWorkflows).toHaveBeenCalledWith({
      status: undefined,
      period: undefined,
      limit: 50,
      offset: 0,
      scope: undefined,
      viewerId: expect.any(String),
    });
  });

  it("passes status, period and pagination through for an admin", async () => {
    const { status } = await get("/api/approvals?status=approved&period=2026-07&page=3&pageSize=10", admin);
    expect(status).toBe(200);
    expect(approvalService.listWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({ status: "approved", period: "2026-07", limit: 10, offset: 20 })
    );
  });

  it("wires the caller's region scope filter (scoped operator sees only in-scope workflows)", async () => {
    const filter = vi.fn(() => ({ clause: "u.created_by = $1", params: ["op-jatim"] }));
    vi.mocked(buildScopeFilter).mockResolvedValue(filter);
    const { status } = await get("/api/approvals", { sub: "op-jatim", role: "operator" });
    expect(status).toBe(200);
    expect(buildScopeFilter).toHaveBeenCalledWith({ id: "op-jatim", role: "operator" });
    expect(approvalService.listWorkflows).toHaveBeenCalledWith(expect.objectContaining({ scope: filter }));
  });

  it("rejects a viewer with 403 (operator+ only)", async () => {
    const { status } = await get("/api/approvals", viewer);
    expect(status).toBe(403);
    expect(approvalService.listWorkflows).not.toHaveBeenCalled();
  });

  it("rejects an unknown status and a malformed page with 400", async () => {
    expect((await get("/api/approvals?status=bogus", admin)).status).toBe(400);
    expect((await get("/api/approvals?page=0", admin)).status).toBe(400);
    expect((await get("/api/approvals?pageSize=500", admin)).status).toBe(400);
    expect((await get("/api/approvals?period=2026-13", admin)).status).toBe(400);
    expect(approvalService.listWorkflows).not.toHaveBeenCalled();
  });
});

describe("GET /api/approvals/periods/locks", () => {
  it("returns the locks shape for a viewer and is a fixed path", async () => {
    const { status, body } = await get("/api/approvals/periods/locks", viewer);
    expect(status).toBe(200);
    expect(body).toEqual({
      data: [{ period: "2026-06", lockedAt: "2026-07-05T00:00:00.000Z", lockedBy: "admin-1", reason: "Tutup buku" }],
    });
    expect(approvalService.getWorkflow).not.toHaveBeenCalled();
  });

  it("rejects the public role", async () => {
    const { status } = await get("/api/approvals/periods/locks", { sub: "p", role: "public" });
    expect(status).toBe(403);
  });
});

async function send(method: string, path: string, user?: { sub: string; role: string }) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(user ? { "x-test-user": JSON.stringify(user) } : {}) },
    body: method === "GET" ? undefined : "{}",
  });
  return response.status;
}

describe("approval route consolidation", () => {
  it("returns 404 for removed route variants", async () => {
    const removedPosts = [
      "/api/approvals/up-1/submit",
      "/api/approvals/submit",
      "/api/approvals/wf-1/review",
      "/api/approvals/wf-1/approve",
      "/api/approvals/wf-1/publish",
      "/api/approvals/review",
      "/api/approvals/approve",
      "/api/approvals/publish",
      "/api/approvals/periods/lock",
      "/api/approvals/periods/unlock",
    ];
    for (const path of removedPosts) {
      expect(await send("POST", path, admin), path).toBe(404);
    }
    expect(await send("GET", "/api/approvals/wf-1", admin)).toBe(404);
  });

  it("routes kept paths to the service", async () => {
    vi.mocked(approvalService.submitUpload).mockResolvedValue(listItem as never);
    vi.mocked(approvalService.reviewWorkflow).mockResolvedValue(listItem as never);
    vi.mocked(approvalService.approveWorkflow).mockResolvedValue(listItem as never);
    vi.mocked(approvalService.publishWorkflow).mockResolvedValue(listItem as never);
    vi.mocked(approvalService.lockFiscalPeriod).mockResolvedValue({} as never);
    vi.mocked(approvalService.unlockFiscalPeriod).mockResolvedValue({} as never);
    vi.mocked(approvalService.getWorkflow).mockResolvedValue(listItem as never);

    expect(await send("POST", "/api/approvals/uploads/up-1/submit", operator)).toBe(200);
    expect(approvalService.submitUpload).toHaveBeenCalledWith("up-1", expect.anything(), undefined);
    expect(await send("POST", "/api/approvals/uploads/wf-1/review", operator)).toBe(200);
    expect(approvalService.reviewWorkflow).toHaveBeenCalledWith("wf-1", expect.anything(), expect.anything());
    expect(await send("POST", "/api/approvals/uploads/wf-1/approve", admin)).toBe(200);
    expect(approvalService.approveWorkflow).toHaveBeenCalledWith("wf-1", expect.anything());
    expect(await send("POST", "/api/approvals/uploads/wf-1/publish", admin)).toBe(200);
    expect(approvalService.publishWorkflow).toHaveBeenCalledWith("wf-1", expect.anything());
    expect(await send("POST", "/api/approvals/periods/2026-07/lock", admin)).toBe(200);
    expect(approvalService.lockFiscalPeriod).toHaveBeenCalledWith("2026-07", expect.anything(), undefined);
    expect(await send("POST", "/api/approvals/periods/2026-07/unlock", admin)).toBe(200);
    expect(approvalService.unlockFiscalPeriod).toHaveBeenCalledWith("2026-07", expect.anything(), undefined);
    expect(await send("GET", "/api/approvals/uploads/wf-1", viewer)).toBe(200);
    expect(approvalService.getWorkflow).toHaveBeenCalledWith("wf-1");
  });
});
