import { Queue, Worker, Job } from 'bullmq';
import ExcelJS from 'exceljs';

import { getPgPool } from '../db/postgres';
import {
  loadValidationContext,
  parseSheetRows,
  validateUploadRow,
  type ParsedUploadRow,
  type ValidatedUploadRow,
} from '../services/upload-validation';
import { logger } from '../utils/logger';
import {
  workerJobsTotal,
  workerJobDuration,
  uploadsTotal,
  uploadParseErrorsTotal,
} from '../utils/metrics';

import type { Pool, PoolClient } from 'pg';

const QUEUE_NAME = 'upload-processing';

let _queue: Queue | undefined;
export function getUploadQueue(): Queue {
  if (!_queue) {
    _queue = new Queue(QUEUE_NAME, {
      connection: {
        url: process.env.REDIS_URL ?? 'redis://localhost:6379',
      },
    });
  }
  return _queue;
}
export const uploadQueue = {
  add: (...args: Parameters<Queue['add']>) => getUploadQueue().add(...args),
};

/** The file itself is unusable; trying again cannot help. */
class UploadParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadParseError';
  }
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);

  const cell = value as Record<string, unknown>;
  if ('result' in cell) return cellText(cell.result);
  if (typeof cell.text === 'string') return cell.text;
  if (Array.isArray(cell.richText)) {
    return cell.richText
      .map((part) => (part && typeof part === 'object' && 'text' in part ? String(part.text) : ''))
      .join('');
  }
  return String(value);
}

async function parseRows(buffer: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch (error) {
    throw new UploadParseError(error instanceof Error ? error.message : 'File tidak dapat dibaca');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new UploadParseError('File tidak memiliki sheet');

  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    rows.push(values.map(cellText));
  });
  return rows;
}

function findingToError(rowNumber: number, finding: ValidatedUploadRow['findings'][number]) {
  return {
    row: rowNumber,
    column: finding.column,
    code: finding.code,
    severity: finding.severity,
    message: finding.message,
    details: finding.details,
  };
}

/**
 * Rows, findings and the final status become visible together: a client that
 * polls while the file is being staged must never review only part of it.
 */
async function stageUpload(pool: Pool, uploadId: string, rows: ParsedUploadRow[]): Promise<void> {
  await pool.query(
    `UPDATE uploads SET status = 'parsing', row_count = $2, updated_at = NOW() WHERE id = $1`,
    [uploadId, rows.length],
  );
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await writeStagedRows(client, uploadId, rows);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function writeStagedRows(db: PoolClient, uploadId: string, rows: ParsedUploadRow[]): Promise<void> {
  const context = await loadValidationContext(db, rows);
  const validated = rows.map((row) => validateUploadRow(context, row));
  const isValid = (row: ValidatedUploadRow) => row.findings.every((finding) => finding.severity !== 'error');

  await db.query(
    `WITH input AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(
         row_number int, raw_values jsonb, province_raw text, region_raw text, code_bps_raw text, source_raw text,
         region_id uuid, region_level smallint, region_code text, region_name text, province_region_id uuid,
         period text, gross_amount numeric, share_amount numeric, net_amount numeric, target_amount numeric,
         status text, findings jsonb)
     ), staged AS (
       INSERT INTO staged_upload_rows(
         upload_id, row_number, raw_values, province_raw, region_raw, code_bps_raw, source_raw,
         region_id, region_level, region_code, region_name, province_region_id,
         period, gross_amount, share_amount, net_amount, target_amount, status, error_count, warning_count)
       SELECT $1, row_number, raw_values, province_raw, region_raw, code_bps_raw, source_raw,
              region_id, region_level, region_code, region_name, province_region_id,
              (period || '-01')::date, gross_amount, share_amount, net_amount, target_amount, status,
              jsonb_array_length(jsonb_path_query_array(findings, '$[*] ? (@.severity == "error")')),
              jsonb_array_length(jsonb_path_query_array(findings, '$[*] ? (@.severity == "warning")'))
         FROM input
       RETURNING id, row_number, revision
     )
     INSERT INTO upload_validation_findings(upload_id, staged_row_id, revision, severity, code, column_name, message, details)
     SELECT $1, staged.id, staged.revision, f->>'severity', f->>'code', f->>'column', f->>'message', COALESCE(f->'details', '{}'::jsonb)
       FROM input JOIN staged USING (row_number), jsonb_array_elements(input.findings) AS f`,
    [
      uploadId,
      JSON.stringify(validated.map((row) => ({
        row_number: row.input.rowNumber,
        raw_values: row.input.rawValues,
        province_raw: row.input.provinceRaw || null,
        region_raw: row.input.regionRaw || null,
        code_bps_raw: row.input.codeBpsRaw || null,
        source_raw: row.input.sourceRaw || null,
        region_id: row.regionId,
        region_level: row.regionLevel,
        region_code: row.regionCode,
        region_name: row.regionName,
        province_region_id: row.provinceRegionId,
        period: row.period,
        gross_amount: row.grossAmount,
        share_amount: row.shareAmount,
        net_amount: row.netAmount,
        target_amount: row.targetAmount,
        status: isValid(row) ? 'valid' : 'invalid',
        findings: row.findings,
      }))),
    ],
  );

  const errors = validated.flatMap((row) => row.findings.map((finding) => findingToError(row.input.rowNumber, finding)));
  const errorCount = errors.filter((finding) => finding.severity === 'error').length;
  const warningCount = errors.length - errorCount;
  const validRows = validated.filter(isValid);
  const periods = validRows.map((row) => row.period).filter((period): period is string => period !== null).sort();
  const summary = {
    totalRows: rows.length,
    validRows: validRows.length,
    totalAmount: validRows.reduce((total, row) => total + (row.grossAmount ?? 0), 0),
    periodRange: { from: periods[0], to: periods[periods.length - 1] },
    errorCount,
    warningCount,
  };
  await db.query(
    `UPDATE uploads
        SET status = 'awaiting_confirmation', summary = $2::jsonb, errors = $3::jsonb,
            error_count = $4, valid_row_count = $5, warning_count = $6, updated_at = NOW()
      WHERE id = $1`,
    [uploadId, JSON.stringify(summary), JSON.stringify(errors), errorCount, validRows.length, warningCount],
  );
}

export async function processUpload(job: Job): Promise<void> {
  const startTime = Date.now();
  const { uploadId, buffer: bufferB64 } = job.data;
  const pool = getPgPool();
  let outcome: 'success' | 'failed' | 'skipped' = 'success';

  try {
    // A redelivered job must not overwrite rows someone is already reviewing,
    // nor revive an upload that was cancelled while it waited.
    const claimed = await pool.query(
      `UPDATE uploads SET status = 'processing', updated_at = NOW()
        WHERE id = $1 AND status IN ('queued', 'processing', 'parsing') RETURNING id`,
      [uploadId],
    );
    if (claimed.rows.length === 0) {
      outcome = 'skipped';
      return;
    }

    const sheet = await readUpload(Buffer.from(bufferB64, 'base64'));
    await stageUpload(pool, uploadId, sheet);
    uploadsTotal.inc({ status: 'awaiting_confirmation' });
  } catch (error) {
    outcome = 'failed';
    const unusableFile = error instanceof UploadParseError;
    if (unusableFile) uploadParseErrorsTotal?.inc();
    const lastAttempt = (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);
    if (unusableFile || lastAttempt) {
      const message = unusableFile ? error.message : 'Terjadi gangguan saat memproses file. Unggah ulang beberapa saat lagi.';
      await pool.query(
        `UPDATE uploads SET status = 'failed', errors = $2, error_count = 1, updated_at = NOW() WHERE id = $1`,
        [uploadId, JSON.stringify([{ row: 0, column: 'file', message }])],
      );
      uploadsTotal.inc({ status: 'failed' });
    }
    if (!unusableFile) throw error; // BullMQ retries.
  } finally {
    if (outcome !== 'skipped') workerJobsTotal.inc({ worker: 'upload', status: outcome });
    const durationMs = Date.now() - startTime;
    workerJobDuration.observe({ worker: 'upload', job_type: 'process_upload' }, durationMs / 1000);
    logger.info({ jobId: job.id, uploadId, status: outcome, duration_ms: durationMs }, '[upload-worker] Job finished');
  }
}

async function readUpload(buffer: Buffer): Promise<ParsedUploadRow[]> {
  const cells = await parseRows(buffer);
  let rows: ParsedUploadRow[];
  try {
    ({ rows } = parseSheetRows(cells));
  } catch (error) {
    throw new UploadParseError(error instanceof Error ? error.message : 'File tidak dapat divalidasi');
  }
  if (rows.length === 0) throw new UploadParseError('File tidak berisi baris data');
  return rows;
}

export function startUploadWorker() {
  const worker = new Worker(QUEUE_NAME, processUpload, {
    connection: {
      url: process.env.REDIS_URL ?? 'redis://localhost:6379',
    },
    concurrency: 2,
  });

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id }, '[upload-worker] Job completed');
  });
  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, '[upload-worker] Job failed');
  });

  logger.info('[upload-worker] Started');
  return worker;
}
