import { Queue, Worker, Job } from 'bullmq';

import { getPgPool } from '../db/postgres';
import { RegionDirectory } from '../services/region-directory';
import { stageRows } from '../services/staged-rows';
import { UploadParseError, readUploadFile } from '../services/upload-file';
import { parseUploadSheets, type ParsedUploadRow } from '../services/upload-layout';
import { logger } from '../utils/logger';
import {
  workerJobsTotal,
  workerJobDuration,
  uploadsTotal,
  uploadParseErrorsTotal,
} from '../utils/metrics';

import type { Pool } from 'pg';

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

    const sheets = await readUploadFile(Buffer.from(bufferB64, 'base64'));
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
