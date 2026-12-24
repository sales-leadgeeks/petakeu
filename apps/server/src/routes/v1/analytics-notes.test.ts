import express, { json } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { analyticsService } from "../../services/analytics-service";
import { assertRegionsInScope } from "../../services/scope-service";
import { AppError } from "../../utils/app-error";
import { errorHandler } from "../../utils/error-handler";

import { analyticsRouter } from "./analytics";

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

vi.mock("../../services/analytics-service", async () => {
  const actual = await vi.importActual<typeof import("../../services/analytics-service")>(
    "../../services/analytics-service"
  );
  return {
    ...actual,
    analyticsService: {
      ...actual.analyticsService,
      upsertReportingNote: vi.fn(),
      deleteReportingNote: vi.fn(),
    },
  };
});

vi.mock("../../services/scope-service", async () => {
  const actual = await vi.importActual<typeof import("../../services/scope-service")>("../../services/scope-service");
  return { ...actual, assertRegionsInScope: vi.fn() };
});

const REGION_ID = "11111111-1111-4111-8111-111111111111";
const NOTE_PATH = `/api/analytics/reporting-matrix/${REGION_ID}/2026-03/note`;

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(json());
  app.use("/api/analytics", analyticsRouter);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.mocked(analyticsService.upsertReportingNote).mockReset();
  vi.mocked(analyticsService.deleteReportingNote).mockReset();
  vi.mocked(assertRegionsInScope).mockReset();
  vi.mocked(assertRegionsInScope).mockResolvedValue(undefined);
});

function as(role: string, sub = `${role}-1`) {
  return { "x-test-user": JSON.stringify({ sub, role }), "content-type": "application/json" };
}

describe("reporting-matrix note routes", () => {
  it("lets an operator upsert a note and passes regionId, period, note and actor id", async () => {
    vi.mocked(analyticsService.upsertReportingNote).mockResolvedValue({
      note: "Data tertunda",
      updatedBy: "operator-1",
      updatedAt: "2026-04-01T00:00:00.000Z",
    });

    const response = await fetch(`${baseUrl}${NOTE_PATH}`, {
      method: "PUT",
      headers: as("operator"),
      body: JSON.stringify({ note: "Data tertunda" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { note: "Data tertunda", updatedBy: "operator-1", updatedAt: "2026-04-01T00:00:00.000Z" },
    });
    expect(analyticsService.upsertReportingNote).toHaveBeenCalledWith(
      REGION_ID,
      "2026-03",
      "Data tertunda",
      "operator-1",
      expect.objectContaining({ method: "PUT", endpoint: NOTE_PATH })
    );
  });

  it("rejects a viewer with 403 on PUT and DELETE", async () => {
    const put = await fetch(`${baseUrl}${NOTE_PATH}`, {
      method: "PUT",
      headers: as("viewer"),
      body: JSON.stringify({ note: "x" }),
    });
    const del = await fetch(`${baseUrl}${NOTE_PATH}`, { method: "DELETE", headers: as("viewer") });

    expect(put.status).toBe(403);
    expect(del.status).toBe(403);
    expect(analyticsService.upsertReportingNote).not.toHaveBeenCalled();
    expect(analyticsService.deleteReportingNote).not.toHaveBeenCalled();
  });

  it("validates the note body (empty, over 2000 chars, unknown keys)", async () => {
    for (const body of [{ note: "" }, { note: "   " }, { note: "a".repeat(2001) }, { note: "ok", extra: 1 }, {}]) {
      const response = await fetch(`${baseUrl}${NOTE_PATH}`, {
        method: "PUT",
        headers: as("operator"),
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
    expect(analyticsService.upsertReportingNote).not.toHaveBeenCalled();
  });

  it("validates regionId and period path params", async () => {
    const badRegion = await fetch(`${baseUrl}/api/analytics/reporting-matrix/not-a-uuid/2026-03/note`, {
      method: "PUT",
      headers: as("operator"),
      body: JSON.stringify({ note: "x" }),
    });
    const badPeriod = await fetch(`${baseUrl}/api/analytics/reporting-matrix/${REGION_ID}/2026-13/note`, {
      method: "DELETE",
      headers: as("admin"),
    });
    expect(badRegion.status).toBe(400);
    expect(badPeriod.status).toBe(400);
  });

  it("lets an admin delete a note with 204", async () => {
    vi.mocked(analyticsService.deleteReportingNote).mockResolvedValue(undefined);

    const response = await fetch(`${baseUrl}${NOTE_PATH}`, { method: "DELETE", headers: as("admin") });

    expect(response.status).toBe(204);
    expect(analyticsService.deleteReportingNote).toHaveBeenCalledWith(
      REGION_ID,
      "2026-03",
      "admin-1",
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("checks the region scope with the actor on PUT and DELETE", async () => {
    vi.mocked(analyticsService.upsertReportingNote).mockResolvedValue({ note: "x", updatedBy: "op", updatedAt: "2026-04-01T00:00:00.000Z" });
    vi.mocked(analyticsService.deleteReportingNote).mockResolvedValue(undefined);
    const user = { sub: "op-jatim", role: "operator" };
    const headers = { "x-test-user": JSON.stringify(user), "content-type": "application/json" };

    await fetch(`${baseUrl}${NOTE_PATH}`, { method: "PUT", headers, body: JSON.stringify({ note: "x" }) });
    await fetch(`${baseUrl}${NOTE_PATH}`, { method: "DELETE", headers });

    const expectedActor = { id: "op-jatim", role: "operator" };
    expect(assertRegionsInScope).toHaveBeenNthCalledWith(1, expectedActor, [REGION_ID]);
    expect(assertRegionsInScope).toHaveBeenNthCalledWith(2, expectedActor, [REGION_ID]);
  });

  it("answers 403 REGION_SCOPE for a notes PUT/DELETE on an out-of-scope region and writes nothing", async () => {
    vi.mocked(assertRegionsInScope).mockRejectedValue(
      new AppError("Anda tidak memiliki akses untuk wilayah: Kota Bandung", 403, { code: "REGION_SCOPE", regionIds: [REGION_ID] })
    );

    const put = await fetch(`${baseUrl}${NOTE_PATH}`, {
      method: "PUT",
      headers: as("operator", "op-jatim"),
      body: JSON.stringify({ note: "Data tertunda" }),
    });
    const del = await fetch(`${baseUrl}${NOTE_PATH}`, { method: "DELETE", headers: as("operator", "op-jatim") });

    expect(put.status).toBe(403);
    expect(await put.json()).toEqual({
      error: "Anda tidak memiliki akses untuk wilayah: Kota Bandung",
      details: { code: "REGION_SCOPE", regionIds: [REGION_ID] },
    });
    expect(del.status).toBe(403);
    expect(analyticsService.upsertReportingNote).not.toHaveBeenCalled();
    expect(analyticsService.deleteReportingNote).not.toHaveBeenCalled();
  });
});
