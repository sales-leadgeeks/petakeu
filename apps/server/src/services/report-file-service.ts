import { getPgPool } from '../db/postgres';
import { logger } from '../utils/logger';

import { deleteReportObject, openReportObject } from './storage-service';

import type { Readable } from 'node:stream';

/** Files of finished reports. They live in storage, which nobody outside can reach, and are served by the API. */

export const REPORT_FORMATS = {
  excel: { extension: 'xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  pdf: { extension: 'pdf', contentType: 'application/pdf' },
} as const;

interface FileRow {
  file_key: string | null;
  format: keyof typeof REPORT_FORMATS;
  from: string;
  to: string;
}

export interface ReportFile {
  filename: string;
  contentType: string;
  size: number;
  stream: Readable;
}

/** Null when the report has no file, or no longer has one. The caller has checked who is asking. */
export async function openReportFile(reportId: string): Promise<ReportFile | null> {
  const { rows } = await getPgPool().query<FileRow>(
    `SELECT file_key, format, COALESCE(period_from, period) AS from, COALESCE(period_to, period) AS to FROM report_jobs WHERE id = $1 AND status = 'completed'`,
    [reportId],
  );
  const row = rows[0];
  if (!row?.file_key) return null;
  const object = await openReportObject(row.file_key);
  if (!object) return null;
  const { extension, contentType } = REPORT_FORMATS[row.format];
  return { ...object, contentType, filename: `laporan-petakeu-${row.from}${row.to === row.from ? '' : `-sd-${row.to}`}.${extension}` };
}

/** The file as an attachment, unless it is larger than `maxBytes`. */
export async function readReportFile(reportId: string, maxBytes: number): Promise<{ filename: string; content: Buffer } | 'missing' | 'too_large'> {
  const file = await openReportFile(reportId);
  if (!file) return 'missing';
  if (file.size > maxBytes) {
    file.stream.destroy();
    return 'too_large';
  }
  const chunks: Buffer[] = [];
  for await (const chunk of file.stream) chunks.push(chunk as Buffer);
  return { filename: file.filename, content: Buffer.concat(chunks) };
}

/** Removes the files of reports past their date. The entries stay, so that people can make them again. */
export async function purgeExpiredReportFiles(): Promise<void> {
  const { rows } = await getPgPool().query<{ id: string; file_key: string }>('SELECT id::text, file_key FROM report_jobs WHERE file_key IS NOT NULL AND expires_at < NOW() LIMIT 1000');
  for (const { id, file_key } of rows) {
    try {
      await deleteReportObject(file_key);
      await getPgPool().query('UPDATE report_jobs SET file_key = NULL WHERE id = $1', [id]);
    } catch (err) {
      logger.warn({ err, reportId: id }, '[reports] Expired file could not be removed');
    }
  }
}
