import express, { json } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { performHealthChecks } from "../../utils/health";
import { errorHandler } from "../../utils/error-handler";

import { metaRouter } from "./meta";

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

vi.mock("../../utils/health", () => ({
  performHealthChecks: vi.fn(),
}));

vi.mock("../../services/freshness-service", () => ({
  freshnessService: { getFreshness: vi.fn() },
}));

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(json());
  app.use("/api/meta", metaRouter);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.mocked(performHealthChecks).mockReset();
});

function as(role: string, sub = `${role}-1`) {
  return { "x-test-user": JSON.stringify({ sub, role }) };
}

const healthy = {
  status: "healthy" as const,
  checks: {
    database: { status: "healthy" as const, latencyMs: 4, details: { query: "SELECT 1", postgisVersion: "3.4.0" } },
    redis: { status: "healthy" as const, latencyMs: 1, details: { command: "PING" } },
    storage: { status: "healthy" as const, latencyMs: 3, details: { buckets: ["uploads", "reports"] } },
    queue: { status: "healthy" as const, latencyMs: 2, details: { uploadQueue: { active: 0 } } },
  },
  timestamp: "2026-11-01T08:00:00.000Z",
  uptime: 123,
};

describe("GET /api/meta/health", () => {
  it("rejects the public role with 403 without running checks", async () => {
    const response = await fetch(`${baseUrl}/api/meta/health`, { headers: as("public") });

    expect(response.status).toBe(403);
    expect(performHealthChecks).not.toHaveBeenCalled();
  });

  it("returns 200 with a { data } envelope for a viewer and strips details", async () => {
    vi.mocked(performHealthChecks).mockResolvedValue(healthy);

    const response = await fetch(`${baseUrl}/api/meta/health`, { headers: as("viewer") });
    const body = (await response.json()) as { data: { status: string; checks: Record<string, Record<string, unknown>>; timestamp: string; uptime: number } };

    expect(response.status).toBe(200);
    expect(body.data.status).toBe("healthy");
    expect(body.data.timestamp).toBe(healthy.timestamp);
    expect(body.data.uptime).toBe(123);
    expect(body.data.checks.database).toEqual({ status: "healthy", latencyMs: 4 });
    for (const check of Object.values(body.data.checks)) {
      expect(check).not.toHaveProperty("details");
    }
  });

  it("answers 200 for degraded", async () => {
    vi.mocked(performHealthChecks).mockResolvedValue({
      ...healthy,
      status: "degraded",
      checks: { ...healthy.checks, storage: { status: "degraded", error: "timeout" } },
    });

    const response = await fetch(`${baseUrl}/api/meta/health`, { headers: as("operator") });

    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { status: string } }).data.status).toBe("degraded");
  });

  it("answers 503 with the same { data } envelope when unhealthy, without details", async () => {
    vi.mocked(performHealthChecks).mockResolvedValue({
      ...healthy,
      status: "unhealthy",
      checks: {
        ...healthy.checks,
        database: { status: "unhealthy", latencyMs: 5000, error: "connection refused", details: { host: "db.internal" } },
      },
    });

    const response = await fetch(`${baseUrl}/api/meta/health`, { headers: as("admin") });
    const body = (await response.json()) as { data: { status: string; checks: Record<string, Record<string, unknown>> } };

    expect(response.status).toBe(503);
    expect(body.data.status).toBe("unhealthy");
    expect(body.data.checks.database).toEqual({ status: "unhealthy", latencyMs: 5000, error: "Tidak dapat dihubungi" });
    expect(JSON.stringify(body)).not.toMatch(/db\.internal|refused/);
  });
});
