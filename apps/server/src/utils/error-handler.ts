import { NextFunction, Request, Response } from "express";

import { AppError } from "./app-error";
import { logger } from "./logger";
import { isUnavailable } from "./unavailable";

const CHECK_VIOLATION = "23514";
const PERIOD_LOCK_TRIGGER_MESSAGE = /^Fiscal period (\d{4}-\d{2}) is locked/;

/**
 * Safety net for the `migrations/006` lock triggers: a write that slipped past
 * the service pre-checks raises `check_violation` with "Fiscal period YYYY-MM is
 * locked". Only that message maps to 409; other check violations stay 500.
 */
export function lockedPeriodFromDbError(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const { code, message } = err as { code?: unknown; message?: unknown };
  if (code !== CHECK_VIOLATION || typeof message !== "string") return null;
  return PERIOD_LOCK_TRIGGER_MESSAGE.exec(message)?.[1] ?? null;
}

const BODY_ERRORS: Record<number, string> = {
  400: "Isi permintaan tidak dapat dibaca",
  413: "Isi permintaan terlalu besar",
  415: "Format isi permintaan tidak didukung"
};
/** Text PostgreSQL cannot store, such as a zero byte. */
const UNSTORABLE_TEXT = new Set(["22021", "22P05"]);
/** `invalid input syntax for type uuid`, and the like. */
const MALFORMED_VALUE = "22P02";

/** Mistakes in the request itself that surface as errors of the body parser or the database. */
function asClientError(err: unknown): { status: number; message: string } | null {
  if (!err || typeof err !== "object") return null;
  const { status, code, name } = err as { status?: unknown; code?: unknown; name?: unknown };
  if (name === 'MulterError') return code === 'LIMIT_FILE_SIZE' ? { status: 413, message: 'Ukuran berkas melebihi 10 MB' } : { status: 400, message: 'Berkas tidak dapat diterima' };
  if (typeof status === "number" && BODY_ERRORS[status]) return { status, message: BODY_ERRORS[status] };
  // An id or a date in the address that is none. The controllers check most of them; this catches the rest.
  if (code === MALFORMED_VALUE) return { status: 400, message: "Permintaan memuat nilai yang formatnya salah" };
  return UNSTORABLE_TEXT.has(String(code)) ? { status: 400, message: "Isian berisi karakter yang tidak dapat disimpan" } : null;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    const { retryAfterSeconds } = (err.details ?? {}) as { retryAfterSeconds?: unknown };
    if (typeof retryAfterSeconds === "number") res.setHeader("Retry-After", String(retryAfterSeconds));
    res.status(err.statusCode).json({
      error: err.message,
      details: err.details,
    });
    return;
  }

  const clientError = asClientError(err);
  if (clientError) {
    res.status(clientError.status).json({ error: clientError.message });
    return;
  }

  const lockedPeriod = lockedPeriodFromDbError(err);
  if (lockedPeriod) {
    res.status(409).json({
      error: `Periode ${lockedPeriod} telah dikunci oleh admin.`,
      details: { lockedPeriods: [lockedPeriod] },
    });
    return;
  }

  if (isUnavailable(err)) {
    logger.error({ err }, "[http] A service that the request needs is away");
    res.setHeader("Retry-After", "30");
    // The web app then shows what it has kept, if there is any.
    res.status(503).json({ error: "Layanan sedang tidak dapat dihubungi. Coba lagi beberapa menit lagi", details: { code: "UNAVAILABLE" } });
    return;
  }

  logger.error({ err }, "[http] Unhandled error");
  res.status(500).json({ error: "Terjadi kesalahan pada server" });
}
