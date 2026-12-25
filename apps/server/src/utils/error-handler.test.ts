import { describe, expect, it, vi } from "vitest";

import { AppError } from "./app-error";
import { errorHandler } from "./error-handler";
import { logger } from "./logger";

function run(err: unknown) {
  const res = { status: vi.fn(), json: vi.fn(), setHeader: vi.fn() };
  res.status.mockReturnValue(res);
  errorHandler(err, {} as never, res as never, vi.fn());
  return res;
}

function dbError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

describe("errorHandler", () => {
  it("maps the period-lock trigger's check_violation to 409 in Bahasa Indonesia", () => {
    const res = run(dbError("23514", "Fiscal period 2026-07 is locked"));
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: "Periode 2026-07 telah dikunci oleh admin.",
      details: { lockedPeriods: ["2026-07"] },
    });
  });

  it("keeps other check violations as 500", () => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const res = run(dbError("23514", 'new row for relation "payments" violates check constraint "amount_positive"'));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Terjadi kesalahan pada server" });
    spy.mockRestore();
  });

  it("does not map the lock text under a different SQLSTATE", () => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const res = run(dbError("P0001", "Fiscal period 2026-07 is locked"));
    expect(res.status).toHaveBeenCalledWith(500);
    spy.mockRestore();
  });

  it("still maps AppError unchanged", () => {
    const res = run(new AppError("Tidak ditemukan", 404, { id: "x" }));
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Tidak ditemukan", details: { id: "x" } });
  });

  it.each([
    ["the database is not there", Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" })],
    ["the database stops", dbError("57P01", "terminating connection due to administrator command")],
    ["the database starts", dbError("57P03", "the database system is starting up")],
    ["a connection breaks", new Error("Connection terminated unexpectedly")],
    ["the disk of the storage is full", Object.assign(new Error("Storage backend has reached its minimum free drive threshold"), { name: "XMinioStorageFull", $metadata: { httpStatusCode: 507 } })],
  ])("says that it is worth trying again when %s", (_when, err) => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const res = run(err);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.setHeader).toHaveBeenCalledWith("Retry-After", "30");
    expect(res.json).toHaveBeenCalledWith({ error: expect.stringContaining("Coba lagi beberapa menit lagi"), details: { code: "UNAVAILABLE" } });
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it("takes a mistake of ours for what it is, and writes it to the log", () => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    for (const err of [new TypeError("x is undefined"), dbError("42703", "column does not exist"), "text", null]) expect(run(err).status).toHaveBeenCalledWith(500);
    expect(spy).toHaveBeenCalledTimes(4);
    spy.mockRestore();
  });
});
