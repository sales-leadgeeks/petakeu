import express, { json } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { scopeService } from "../../services/scope-service";
import { errorHandler } from "../../utils/error-handler";

import { meRouter } from "./me";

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

vi.mock("../../services/scope-service", async () => {
  const actual = await vi.importActual<typeof import("../../services/scope-service")>("../../services/scope-service");
  return {
    ...actual,
    scopeService: {
      ...actual.scopeService,
      getUserScope: vi.fn(),
      scopeTopRegions: vi.fn(),
    },
  };
});

const JATIM = "00000000-0000-4000-8000-000000000035";

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(json());
  app.use("/api/me", meRouter);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.mocked(scopeService.getUserScope).mockReset();
  vi.mocked(scopeService.scopeTopRegions).mockReset();
});

function headers(user: Record<string, unknown>) {
  return { "x-test-user": JSON.stringify(user), "content-type": "application/json" };
}

const operator = { sub: "op-jatim", role: "operator" };

describe("GET /api/me", () => {
  it("returns sub, role and the effective scope for any authenticated role", async () => {
    vi.mocked(scopeService.getUserScope).mockResolvedValue({ unrestricted: false, regionIds: [JATIM], provinceIds: [] });
    vi.mocked(scopeService.scopeTopRegions).mockResolvedValue([{ regionId: JATIM, name: "Jawa Timur", level: 1 }]);

    const response = await fetch(`${baseUrl}/api/me`, { headers: headers({ ...operator, email: "op@contoh.go.id", name: "Operator Jatim" }) });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        sub: "op-jatim",
        email: "op@contoh.go.id",
        name: "Operator Jatim",
        role: "operator",
        signInThrough: null,
        scope: { unrestricted: false, regionIds: [JATIM], regions: [{ regionId: JATIM, name: "Jawa Timur", level: 1 }] },
      },
    });
    expect(scopeService.getUserScope).toHaveBeenCalledWith({ id: "op-jatim", role: "operator" });
  });

  it("answers 401 without an identity", async () => {
    const response = await fetch(`${baseUrl}/api/me`);
    expect(response.status).toBe(401);
  });
});
