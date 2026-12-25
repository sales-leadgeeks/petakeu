import { Worker, type Job } from 'bullmq';

import { getPgPool } from '../db/postgres';
import { RegionDirectory } from '../services/region-directory';
import { stageRows } from '../services/staged-rows';
import { readUploadObject } from '../services/storage-service';
import { UploadParseError, readUploadFile } from '../services/upload-file';
import { parseUploadSheets, type ParsedUploadRow } from '../services/upload-layout';
import { logger } from '../utils/logger';
import {
  workerJobsTotal,
  workerJobDuration,
  uploadsTotal,
  uploadParseErrorsTotal,
} from '../utils/metrics';

import { QUEUES, redisConnection } from './queues';

import type { Pool } from 'pg';

export interface UploadJobData {
  uploadId: string;
}

/**
 * Rows, findings and the final status become visible together: a client that
 * polls while the file is being staged must never review only part of it.
 */
async function stageUpload(pool: Pool, uploadId: string, rows: ParsedUploadRow[]): Promise<boolean> {
  await pool.query(
    `UPDATE uploads SET status = 'parsing', row_count = $2, updated_at = NOW() WHERE id = $1 AND status = 'processing'`,
    [uploadId, rows.length],
  );
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // It may have been cancelled while the file was being read.
    const active = await client.query(`SELECT 1 FROM uploads WHERE id = $1 AND status = 'parsing' FOR UPDATE`, [uploadId]);
    if (active.rows.length === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    await stageRows(client, uploadId, rows);
    await client.query(`UPDATE uploads SET status = 'awaiting_confirmation', updated_at = NOW() WHERE id = $1`, [uploadId]);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function processUpload(job: Job<UploadJobData>): Promise<void> {
  const startTime = Date.now();
  const { uploadId } = job.data;
  const pool = getPgPool();
  let outcome: 'success' | 'failed' | 'skipped' = 'success';

  try {
    // A redelivered job must not overwrite rows someone is already reviewing,
    // nor revive an upload that was cancelled while it waited.
    const claimed = await pool.query<{ storage_path: string | null }>(
      `UPDATE uploads SET status = 'processing', updated_at = NOW()
        WHERE id = $1 AND status IN ('queued', 'processing', 'parsing') RETURNING storage_path`,
      [uploadId],
    );
    if (claimed.rows.length === 0) {
      outcome = 'skipped';
      return;
    }

    const { storage_path: key } = claimed.rows[0];
    const content = key ? await readUploadObject(key) : null;
    if (!content) throw new UploadParseError('Berkas aslinya tidak ditemukan lagi. Unggah ulang berkasnya.');
    const sheets = await readUploadFile(content);
    const directory = await RegionDirectory.load(pool);
    const rows = parseUploadSheets(sheets, (name) => directory.findByName(name).some((region) => region.level === 2));
    if (!(await stageUpload(pool, uploadId, rows))) {
      outcome = 'skipped';
      return;
    }
    uploadsTotal.inc({ status: 'awaiting_confirmation' });
  } catch (error) {
    outcome = 'failed';
    const unusableFile = error instanceof UploadParseError;
    if (unusableFile) uploadParseErrorsTotal?.inc();
    const lastAttempt = (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);
    if (unusableFile || lastAttempt) {
      const message = unusableFile ? error.message : 'Terjadi gangguan saat memproses file. Unggah ulang beberapa saat lagi.';
      await pool.query(
        `UPDATE uploads SET status = 'failed', errors = $2, error_count = 1, updated_at = NOW()
          WHERE id = $1 AND status IN ('processing', 'parsing')`,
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

export function startUploadWorker(): Worker<UploadJobData> {
  const worker = new Worker<UploadJobData>(QUEUES.uploads, processUpload, { connection: redisConnection(), concurrency: 2 });
  worker.on('error', (err) => logger.error({ err }, '[upload-worker] Worker error'));
  logger.info('[upload-worker] Started');
  return worker;
}
