import { once } from 'node:events';
import { setImmediate as nextMacrotask } from 'node:timers/promises';

import ExcelJS from 'exceljs';
import { Request, Response } from 'express';

import { getRequestId } from '../middleware/request-context';
import {
  AUDIT_EXPORT_MAX_ROWS,
  auditService,
  type AuditLogFilters,
  type AuditLogItem,
} from '../services/audit-service';
import { asyncHandler } from '../utils/async-handler';
import { waitForZipInput } from '../utils/xlsx-stream';

/** Excel's hard limit on the number of characters in one cell. */
export const EXCEL_MAX_CELL_CHARS = 32_767;
export const CELL_TRUNCATION_MARKER = '…[dipotong]';

const EXPORT_BATCH_SIZE = 1000;
const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const AUDIT_EXPORT_HEADERS = [
  'Waktu (UTC)',
  'Peristiwa',
  'Aksi',
  'Metode',
  'Endpoint',
  'Status',
  'Pengguna',
  'ID pengguna',
  'Sumber daya',
  'ID sumber daya',
  'ID permintaan',
  'Alamat IP',
  'User agent',
  'Detail',
] as const;

type ParsedAuditFilters =
  | { ok: true; filters: AuditLogFilters; limit: number; offset: number }
  | { ok: false; error: string };

/** Shared query parsing for the list and export endpoints (identical 400s). */
export function parseAuditFilters(req: Request): ParsedAuditFilters {
  const { userId, event, action, resource, from, to, limit, offset } = req.query;

  const parsedLimit = limit ? parseInt(String(limit), 10) : 50;
  const parsedOffset = offset ? parseInt(String(offset), 10) : 0;

  if (isNaN(parsedLimit) || isNaN(parsedOffset)) {
    return { ok: false, error: 'Parameter limit atau offset tidak valid: harus berupa angka' };
  }

  return {
    ok: true,
    filters: {
      userId: userId ? String(userId) : undefined,
      event: event ? String(event) : undefined,
      action: action ? String(action) : undefined,
      resource: resource ? String(resource) : undefined,
      from: from ? String(from) : undefined,
      to: to ? String(to) : undefined,
    },
    limit: Math.max(1, Math.min(parsedLimit, 500)),
    offset: Math.max(0, parsedOffset),
  };
}

/**
 * Truncates text to Excel's 32,767-character cell limit, ending with a visible
 * marker so the result (marker included) still fits in one cell.
 */
export function clampCellText(value: string): string {
  if (value.length <= EXCEL_MAX_CELL_CHARS) return value;
  let cut = EXCEL_MAX_CELL_CHARS - CELL_TRUNCATION_MARKER.length;
  // Do not split a UTF-16 surrogate pair.
  const code = value.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return value.slice(0, cut) + CELL_TRUNCATION_MARKER;
}

function textCell(value: string | null | undefined): string {
  return value == null ? '' : clampCellText(String(value));
}

function toExportRow(item: AuditLogItem): (string | number)[] {
  return [
    textCell(item.timestamp),
    textCell(item.event),
    textCell(item.action),
    textCell(item.method),
    textCell(item.endpoint),
    item.status_code == null ? '' : Number(item.status_code),
    textCell(item.user_name),
    textCell(item.user_id),
    textCell(item.resource),
    textCell(item.resource_id),
    textCell(item.request_id),
    textCell(item.ip_address),
    textCell(item.user_agent),
    item.details == null ? '' : clampCellText(JSON.stringify(item.details)),
  ];
}

function clientIp(req: Request): string {
  const rawIp = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
  return rawIp || req.socket.remoteAddress || req.ip || '';
}

function needsDrain(res: Response): boolean {
  return res.writableNeedDrain || res.writableLength >= res.writableHighWaterMark;
}

const listAuditLogs = asyncHandler(async (req: Request, res: Response) => {
  const parsed = parseAuditFilters(req);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const result = await auditService.getAuditLogs({
    ...parsed.filters,
    limit: parsed.limit,
    offset: parsed.offset,
  });

  res.json(result);
});

type ExportOutcome = 'completed' | 'aborted' | 'failed';

/**
 * Streams the filtered audit log as XLSX (newest first, capped at
 * AUDIT_EXPORT_MAX_ROWS). The export itself is audited exactly once, in
 * `finally`, with outcome completed | aborted | failed.
 */
const exportAuditLogsXlsx = asyncHandler(async (req: Request, res: Response) => {
  const parsed = parseAuditFilters(req);
  if (!parsed.ok) {
    // Not audited, matching the list endpoint's 400.
    res.status(400).json({ error: parsed.error });
    return;
  }
  const { filters } = parsed;

  let outcome: ExportOutcome = 'failed';
  let rowCount = 0;
  let truncated = false;
  let failureStatus: number | undefined;

  let clientGone = false;
  const closed = new Promise<'aborted' | 'finished'>((resolve) => {
    res.once('close', () => resolve(res.writableFinished ? 'finished' : 'aborted'));
  });
  void closed.then((state) => {
    if (state === 'aborted') clientGone = true;
  });
  const isGone = () => clientGone || (res.destroyed && !res.writableFinished);

  const iterator = auditService.iterateAuditLogs(filters, {
    batchSize: EXPORT_BATCH_SIZE,
    maxRows: AUDIT_EXPORT_MAX_ROWS + 1,
  });

  try {
    // Fetch the first batch before any header so filter/DB errors still
    // reach the error handler as a JSON 4xx/5xx.
    let next = await iterator.next();

    res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
    res.setHeader('Content-Disposition', 'attachment; filename="petakeu-audit-log.xlsx"');
    res.setHeader('Cache-Control', 'no-store');
    // Commit to a 200 now: any later failure destroys the stream instead of
    // racing the error handler against bytes the zip writer has queued.
    res.flushHeaders();

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: res,
      useStyles: false,
      useSharedStrings: false,
    });
    const worksheet = workbook.addWorksheet('Log audit');
    worksheet.addRow([...AUDIT_EXPORT_HEADERS]).commit();

    let inBatch = 0;
    while (!next.done && !isGone()) {
      if (rowCount >= AUDIT_EXPORT_MAX_ROWS) {
        truncated = true;
        break;
      }
      worksheet.addRow(toExportRow(next.value)).commit();
      rowCount += 1;
      inBatch += 1;

      if (inBatch >= EXPORT_BATCH_SIZE) {
        inBatch = 0;
        // Let the zip/pipe machinery flush queued bytes into `res` so the
        // backpressure check below sees real buffer state (an in-memory or
        // cached iterator would otherwise never leave the microtask queue).
        await nextMacrotask();
        if (isGone()) break;
        await waitForZipInput(worksheet, closed);
        if (isGone()) break;
        if (needsDrain(res)) {
          await Promise.race([
            once(res, 'drain').then(
              () => 'drained' as const,
              () => 'aborted' as const,
            ),
            closed,
          ]);
        }
        if (isGone()) break;
      }

      next = await iterator.next();
    }

    if (isGone()) {
      // The client went away: never commit a workbook nobody will receive.
      outcome = 'aborted';
      return;
    }

    const committed = await Promise.race([
      workbook.commit().then(() => 'committed' as const),
      closed,
    ]);
    outcome = committed === 'aborted' || isGone() ? 'aborted' : 'completed';
  } catch (err) {
    outcome = 'failed';
    if (res.headersSent) {
      res.destroy(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    const status = (err as { statusCode?: unknown } | null)?.statusCode;
    failureStatus = typeof status === 'number' ? status : 500;
    throw err;
  } finally {
    void iterator.return(undefined).catch(() => undefined);
    await auditService.logAudit({
      event: 'audit_logs.export',
      action: 'export',
      endpoint: req.originalUrl || req.url,
      method: 'GET',
      user_id: req.user?.sub,
      request_id: getRequestId(req),
      resource: 'audit_logs',
      status_code: failureStatus ?? res.statusCode,
      ip_address: clientIp(req),
      user_agent: req.headers['user-agent'] || '',
      details: { filters, rowCount, truncated, outcome },
    });
  }
});

export const auditController = {
  listAuditLogs,
  exportAuditLogsXlsx,
};
