import { randomBytes } from "node:crypto";

import ExcelJS from "exceljs";
import express, { json } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AUDIT_EXPORT_HEADERS,
  CELL_TRUNCATION_MARKER,
  EXCEL_MAX_CELL_CHARS,
  clampCellText,
} from "../../controllers/audit-controller";
import { AUDIT_EXPORT_MAX_ROWS, auditService, type AuditLogItem } from "../../services/audit-service";
import { errorHandler } from "../../utils/error-handler";

import { auditRouter } from "./audit";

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

vi.mock("../../services/audit-service", async () => {
  const actual = await vi.importActual<typeof import("../../services/audit-service")>(
    "../../services/audit-service"
  );
  return {
    ...actual,
    auditService: {
      ...actual.auditService,
      logAudit: vi.fn(),
      getAuditLogs: vi.fn(),
      iterateAuditLogs: vi.fn(),
    },
  };
});

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const admin = { sub: "admin-1", role: "admin" };
const operator = { sub: "operator-1", role: "operator" };

function item(overrides: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    timestamp: "2026-10-25T03:00:00.000Z",
    event: "post.uploads",
    request_id: "req-1",
    user_id: "operator-1",
    user_name: "Budi Santoso",
    action: "post",
    resource: "uploads",
    resource_id: "up-1",
    endpoint: "/api/v1/uploads",
    method: "POST",
    status_code: 201,
    ip_address: "127.0.0.1",
    user_agent: "vitest",
    details: { ok: true },
    ...overrides,
  };
}

function mockRows(rows: AuditLogItem[]) {
  vi.mocked(auditService.iterateAuditLogs).mockImplementation(async function* () {
    yield* rows;
  });
}

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(json());
  app.use("/api/v1/audit-logs", auditRouter);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(auditService.logAudit).mockReset();
  vi.mocked(auditService.logAudit).mockResolvedValue(undefined);
  vi.mocked(auditService.iterateAuditLogs).mockReset();
  vi.mocked(auditService.getAuditLogs).mockReset();
});

function exportUrl(query = "") {
  return `${baseUrl}/api/v1/audit-logs/export${query}`;
}

function headers(user: { sub: string; role: string }) {
  return { "x-test-user": JSON.stringify(user) };
}

async function loadWorkbook(response: globalThis.Response) {
  const buffer = Buffer.from(await response.arrayBuffer());
  const workbook = new ExcelJS.Workbook();
  // exceljs' load() is typed against an older Buffer definition.
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.getWorksheet("Log audit");
  if (!sheet) throw new Error("worksheet 'Log audit' missing");
  return sheet;
}

function lastAuditCall() {
  const calls = vi.mocked(auditService.logAudit).mock.calls;
  expect(calls).toHaveLength(1);
  return calls[0][0];
}

describe("clampCellText", () => {
  it("leaves short text alone and clamps long text to the Excel limit with a marker", () => {
    expect(clampCellText("abc")).toBe("abc");
    const clamped = clampCellText("x".repeat(40_000));
    expect(clamped).toHaveLength(EXCEL_MAX_CELL_CHARS);
    expect(clamped.endsWith(CELL_TRUNCATION_MARKER)).toBe(true);
  });
});

describe("GET /api/v1/audit-logs/export", () => {
  it("rejects an operator with 403 and does not export", async () => {
    const response = await fetch(exportUrl(), { headers: headers(operator) });
    expect(response.status).toBe(403);
    expect(auditService.iterateAuditLogs).not.toHaveBeenCalled();
    expect(auditService.logAudit).not.toHaveBeenCalled();
  });

  it("returns a JSON 400 for an invalid limit-style filter without XLSX headers or an audit row", async () => {
    const response = await fetch(exportUrl("?limit=abc"), { headers: headers(admin) });
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.json()).toEqual({
      error: "Parameter limit atau offset tidak valid: harus berupa angka",
    });
    expect(auditService.iterateAuditLogs).not.toHaveBeenCalled();
    expect(auditService.logAudit).not.toHaveBeenCalled();
  });

  it("returns a JSON 500 when the first batch fails and audits it once as failed", async () => {
    vi.mocked(auditService.iterateAuditLogs).mockImplementation(
      // eslint-disable-next-line require-yield
      async function* () {
        throw new Error("db down");
      }
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await fetch(exportUrl(), { headers: headers(admin) });
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(lastAuditCall()).toMatchObject({
      action: "export",
      status_code: 500,
      details: { outcome: "failed", rowCount: 0 },
    });
  });

  it("streams a workbook with literal formula-like strings and clamped cells", async () => {
    mockRows([
      item({
        event: '=HYPERLINK("x")',
        action: "+1",
        method: "-1",
        endpoint: "@cmd",
        user_id: null,
        details: { blob: "y".repeat(40_000) },
      }),
    ]);

    const response = await fetch(exportUrl("?action=post&from=2026-10-01T00:00:00.000Z"), {
      headers: { ...headers(admin), "user-agent": "audit-test" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(XLSX_TYPE);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="petakeu-audit-log.xlsx"');
    expect(response.headers.get("cache-control")).toBe("no-store");

    const sheet = await loadWorkbook(response);
    expect(sheet.getRow(1).values).toEqual([undefined, ...AUDIT_EXPORT_HEADERS]);

    const row = sheet.getRow(2);
    for (const [col, literal] of [
      [2, '=HYPERLINK("x")'],
      [3, "+1"],
      [4, "-1"],
      [5, "@cmd"],
    ] as const) {
      const cell = row.getCell(col);
      expect(cell.type).toBe(ExcelJS.ValueType.String);
      expect(cell.value).toBe(literal);
    }
    expect(row.getCell(1).value).toBe("2026-10-25T03:00:00.000Z");
    expect(row.getCell(6).value).toBe(201);
    const detail = String(row.getCell(14).value);
    expect(detail).toHaveLength(EXCEL_MAX_CELL_CHARS);
    expect(detail.endsWith(CELL_TRUNCATION_MARKER)).toBe(true);

    expect(auditService.iterateAuditLogs).toHaveBeenCalledWith(
      expect.objectContaining({ action: "post", from: "2026-10-01T00:00:00.000Z" }),
      { batchSize: 1000, maxRows: AUDIT_EXPORT_MAX_ROWS + 1 }
    );
    expect(lastAuditCall()).toMatchObject({
      event: "audit_logs.export",
      action: "export",
      method: "GET",
      resource: "audit_logs",
      user_id: "admin-1",
      status_code: 200,
      user_agent: "audit-test",
      endpoint: "/api/v1/audit-logs/export?action=post&from=2026-10-01T00:00:00.000Z",
      details: {
        filters: expect.objectContaining({ action: "post", from: "2026-10-01T00:00:00.000Z" }),
        rowCount: 1,
        truncated: false,
        outcome: "completed",
      },
    });
  });

  it("writes exactly AUDIT_EXPORT_MAX_ROWS data rows and flags truncation", async () => {
    const template = item({ details: null, user_agent: null });
    vi.mocked(auditService.iterateAuditLogs).mockImplementation(async function* () {
      for (let i = 0; i < AUDIT_EXPORT_MAX_ROWS + 1; i += 1) yield template;
    });

    const response = await fetch(exportUrl(), { headers: headers(admin) });
    expect(response.status).toBe(200);
    const sheet = await loadWorkbook(response);
    expect(sheet.rowCount).toBe(AUDIT_EXPORT_MAX_ROWS + 1); // + header row

    expect(lastAuditCall()).toMatchObject({
      action: "export",
      details: { rowCount: AUDIT_EXPORT_MAX_ROWS, truncated: true, outcome: "completed" },
    });
  }, 60_000);

  it("destroys the stream and audits once as failed when the iterator throws after headers", async () => {
    vi.mocked(auditService.iterateAuditLogs).mockImplementation(async function* () {
      yield item();
      throw new Error("connection reset");
    });

    const response = await fetch(exportUrl(), { headers: headers(admin) });
    expect(response.status).toBe(200);
    await expect(response.arrayBuffer()).rejects.toThrow();

    await vi.waitFor(() => expect(auditService.logAudit).toHaveBeenCalled());
    expect(lastAuditCall()).toMatchObject({
      action: "export",
      details: { outcome: "failed", rowCount: 1 },
    });
  });

  it("stops iterating, never commits, and audits once as aborted when a paused client aborts", async () => {
    const commitSpy = vi.spyOn(ExcelJS.stream.xlsx.WorkbookWriter.prototype, "commit");
    let yielded = 0;
    let iteratorClosed = false;
    vi.mocked(auditService.iterateAuditLogs).mockImplementation(async function* () {
      try {
        for (let i = 0; i < AUDIT_EXPORT_MAX_ROWS + 1; i += 1) {
          // Simulate per-batch database latency, which also gives the zip
          // pipeline real time to push bytes into the response.
          if (i % 1000 === 0) await new Promise((resolve) => setTimeout(resolve, 10));
          yielded += 1;
          // Incompressible payload so the response quickly needs to drain.
          yield item({ details: { noise: randomBytes(1024).toString("base64") } });
        }
      } finally {
        iteratorClosed = true;
      }
    });

    const controller = new AbortController();
    const response = await fetch(exportUrl(), { headers: headers(admin), signal: controller.signal });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    await reader.read(); // start reading, then pause without consuming

    // Wait until the handler is parked on backpressure (it stops pulling rows).
    let previous = -1;
    await vi.waitFor(
      () => {
        const settled = yielded === previous && yielded > 0;
        previous = yielded;
        if (!settled) throw new Error("still writing");
      },
      { timeout: 10_000, interval: 200 }
    );
    expect(yielded).toBeLessThan(AUDIT_EXPORT_MAX_ROWS);

    controller.abort();
    await reader.cancel().catch(() => undefined);

    await vi.waitFor(() => expect(auditService.logAudit).toHaveBeenCalled(), { timeout: 5_000 });
    const pausedAt = yielded;
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(yielded).toBe(pausedAt);
    expect(iteratorClosed).toBe(true);
    expect(commitSpy).not.toHaveBeenCalled();
    expect(lastAuditCall()).toMatchObject({
      action: "export",
      details: { outcome: "aborted", truncated: false },
    });
  }, 30_000);
});

describe("GET /api/v1/audit-logs", () => {
  it("still lists with the shared filter parser and does not audit the GET", async () => {
    vi.mocked(auditService.getAuditLogs).mockResolvedValue({ data: [], total: 0 });
    const response = await fetch(`${baseUrl}/api/v1/audit-logs?action=post&limit=900&offset=-3`, {
      headers: headers(admin),
    });
    expect(response.status).toBe(200);
    expect(auditService.getAuditLogs).toHaveBeenCalledWith({
      userId: undefined,
      event: undefined,
      action: "post",
      resource: undefined,
      from: undefined,
      to: undefined,
      limit: 500,
      offset: 0,
    });
    expect(auditService.logAudit).not.toHaveBeenCalled();
  });

  it("keeps the 400 for a non-numeric offset", async () => {
    const response = await fetch(`${baseUrl}/api/v1/audit-logs?offset=x`, { headers: headers(admin) });
    expect(response.status).toBe(400);
  });
});
