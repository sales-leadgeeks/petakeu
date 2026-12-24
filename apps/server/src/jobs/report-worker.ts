import { PassThrough } from 'stream';

import { Queue, Worker, Job } from 'bullmq';

import { getPgPool } from '../db/postgres';
import { loadReportData, type ReportData, type ReportQuery } from '../reports/report-data';
import { writeExcelReport } from '../reports/report-excel';
import { writePdfReport } from '../reports/report-pdf';
import { SECTIONS_BY_TYPE } from '../reports/report-sections';
import { uploadReportStream, getReportDownloadUrl } from '../services/storage-service';
import { logger } from '../utils/logger';
import { workerJobsTotal, workerJobDuration, reportsTotal } from '../utils/metrics';
import { parseReportBranding } from '../validators/report';

import type { ReportJobData, ReportSummary } from '../types/report';

const QUEUE_NAME = 'report-generation';

let _queue: Queue | undefined;
export function getReportQueue(): Queue {
  if (!_queue) {
    _queue = new Queue(QUEUE_NAME, {
      connection: {
        url: process.env.REDIS_URL ?? 'redis://localhost:6379',
      },
    });
  }
  return _queue;
}
export const reportQueue = {
  add: (...args: Parameters<Queue['add']>) => getReportQueue().add(...args),
};

const FORMATS = {
  excel: { extension: 'xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  pdf: { extension: 'pdf', contentType: 'application/pdf' },
} as const;

function queryFromJob(job: ReportJobData): ReportQuery {
  return {
    from: job.periodFrom ?? job.period,
    to: job.periodTo ?? job.period,
    regionIds: job.regionIds,
    provinceIds: job.provinceIds,
    revenueTypes: job.revenueTypes,
    amountBasis: job.amountBasis ?? 'gross',
    rankingCriterion: job.rankingCriterion ?? 'total',
  };
}

function summarize(data: ReportData): ReportSummary {
  return {
    ...data.totals,
    regions: data.regions.length,
    missingData: { expected: data.expected, reported: data.expected - data.missing.length, missing: data.missing.length },
  };
}

export async function generateReport(job: Job<ReportJobData>): Promise<void> {
  const startTime = Date.now();
  const { jobId, period, format, reportType = 'full' } = job.data;
  const pool = getPgPool();

  await pool.query(`UPDATE report_jobs SET status = 'processing', updated_at = NOW() WHERE id = $1`, [jobId]);

  try {
    const { extension, contentType } = FORMATS[format];
    const data = await loadReportData(queryFromJob(job.data));
    const sections = SECTIONS_BY_TYPE[reportType];
    const key = `${jobId}.${extension}`;

    // The file is sent to storage while it is being written, so its size never
    // has to fit in memory. If either side fails, the other must stop as well.
    const stream = new PassThrough();
    const generation = format === 'excel'
      ? writeExcelReport(data, sections, stream)
      : writePdfReport(data, sections, stream, { branding: parseReportBranding(job.data.branding) });
    generation.catch((error: unknown) => stream.destroy(error instanceof Error ? error : new Error(String(error))));
    const upload = uploadReportStream(key, stream, contentType);
    upload.catch((error: unknown) => stream.destroy(error instanceof Error ? error : new Error(String(error))));
    await Promise.all([generation, upload]);

    await pool.query(
      `UPDATE report_jobs SET status = 'completed', download_url = $2, summary = $3, error = NULL, updated_at = NOW() WHERE id = $1`,
      [jobId, await getReportDownloadUrl(key), JSON.stringify(summarize(data))],
    );
    reportsTotal.inc({ format, status: 'completed' });
    workerJobsTotal.inc({ worker: 'report', status: 'success' });
    logger.info({ jobId, format, period, regions: data.regions.length, duration_ms: Date.now() - startTime }, '[report-worker] Report completed');
  } catch (err) {
    // The page shows this text, so it must not carry internals; the log has them.
    await pool.query(
      `UPDATE report_jobs SET status = 'failed', error = $2, updated_at = NOW() WHERE id = $1`,
      [jobId, 'Laporan gagal dibuat karena gangguan sistem. Coba buat ulang.'],
    );
    reportsTotal.inc({ format, status: 'failed' });
    workerJobsTotal.inc({ worker: 'report', status: 'failed' });
    logger.error({ jobId, err, format, period, duration_ms: Date.now() - startTime }, '[report-worker] Report failed');
    throw err;
  } finally {
    workerJobDuration.observe({ worker: 'report', job_type: format }, (Date.now() - startTime) / 1000);
  }
}

export function startReportWorker() {
  const worker = new Worker<ReportJobData>(QUEUE_NAME, generateReport, {
    connection: {
      url: process.env.REDIS_URL ?? 'redis://localhost:6379',
    },
    concurrency: 1,
  });

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id }, '[report-worker] Job completed');
  });
  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, '[report-worker] Job failed');
  });

  logger.info('[report-worker] Started');
  return worker;
}
