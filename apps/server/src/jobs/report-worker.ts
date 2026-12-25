import { PassThrough, Readable } from 'node:stream';

import { Worker, type Job } from 'bullmq';

import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { writeExcelReport } from '../reports/report-excel';
import { writePdfReport } from '../reports/report-pdf';
import { REPORT_COLUMNS, loadReportContent, type ReportRow } from '../services/report-content-service';
import { SYSTEM_FAILURE, deliverReport, failReport } from '../services/report-delivery-service';
import { REPORT_FORMATS } from '../services/report-file-service';
import { storeReportObject } from '../services/storage-service';
import { isVisualReportConfigured, renderVisualReport } from '../services/visual-report';
import { AppError } from '../utils/app-error';
import { describeFailure } from '../utils/describe-failure';
import { logger } from '../utils/logger';
import { workerJobsTotal, workerJobDuration, reportsDrawnTotal, reportsTotal } from '../utils/metrics';

import { QUEUES, redisConnection } from './queues';

import type { ReportData } from '../reports/report-data';
import type { ReportLayout } from '../reports/report-layout';
import type { ReportJobData, ReportSummary } from '../types/report';

/** The requester may no longer see what they asked for. */
const isRefusal = (error: unknown): error is AppError => error instanceof AppError && error.statusCode === 403;

function summarize(data: ReportData): ReportSummary {
  return {
    ...data.totals,
    regions: data.regions.length,
    missingData: { expected: data.expected, reported: data.expected - data.missing.length, missing: data.missing.length },
  };
}

/** The PDF with map and charts. Without a browser, or when it fails, the plain one takes its place. */
async function drawPdf(jobId: string, layout: ReportLayout): Promise<{ pdf?: Buffer; notice?: string }> {
  if (!isVisualReportConfigured()) return {};
  try {
    const pdf = await renderVisualReport(jobId, layout.footer);
    reportsDrawnTotal.inc({ outcome: 'drawn' });
    return { pdf };
  } catch (err) {
    reportsDrawnTotal.inc({ outcome: 'plain' });
    logger.warn({ err, jobId }, '[report-worker] Browser failed; writing the plain PDF');
    return { notice: 'Peta dan grafik tidak dapat digambar saat laporan ini dibuat.' };
  }
}

export async function generateReport(job: Job<ReportJobData>): Promise<void> {
  const startTime = Date.now();
  const { jobId } = job.data;
  // A job may be delivered twice; a finished report is not made again.
  const { rows } = await getPgPool().query<ReportRow>(
    `UPDATE report_jobs SET status = 'processing', updated_at = NOW() WHERE id = $1 AND status IN ('queued', 'processing')
     RETURNING ${REPORT_COLUMNS}`,
    [jobId],
  );
  const report = rows[0];
  if (!report) return;
  const { format } = report;

  try {
    const { extension, contentType } = REPORT_FORMATS[format];
    const { data, layout } = await loadReportContent(report);
    const key = `${jobId}.${extension}`;
    const drawn = format === 'pdf' ? await drawPdf(jobId, layout) : null;
    // Delivered twice, the other run may have finished meanwhile; its file stays.
    const { rowCount: wanted } = await getPgPool().query("SELECT 1 FROM report_jobs WHERE id = $1 AND status = 'processing'", [jobId]);
    if (!wanted) return;
    if (drawn?.pdf) {
      await storeReportObject(key, Readable.from(drawn.pdf), contentType);
    } else {
      // The file is sent to storage while it is being written, so its size never
      // has to fit in memory. If either side fails, the other must stop as well.
      const stream = new PassThrough();
      const generation = format === 'excel' ? writeExcelReport(data, layout, stream) : writePdfReport(data, layout, stream, drawn?.notice);
      const stop = (error: unknown) => stream.destroy(error instanceof Error ? error : new Error(String(error)));
      generation.catch(stop);
      const upload = storeReportObject(key, stream, contentType);
      upload.catch(stop);
      await Promise.all([generation, upload]);
    }

    const summary = summarize(data);
    // Finished and sent on together: neither a report nobody hears of, nor a message about one that failed.
    await inTransaction(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE report_jobs SET status = 'completed', file_key = $2, summary = $3, scope_region_ids = $4, error = NULL, updated_at = NOW(), expires_at = NOW() + INTERVAL '30 days' WHERE id = $1 AND status = 'processing'`,
        [jobId, key, JSON.stringify(summary), data.regions.map((region) => region.regionId)],
      );
      if (rowCount === 1) await deliverReport(client, report, summary);
    });
    reportsTotal.inc({ format, status: 'completed' });
    workerJobsTotal.inc({ worker: 'report', status: 'success' });
    logger.info({ jobId, format, regions: data.regions.length, duration_ms: Date.now() - startTime }, '[report-worker] Report completed');
  } catch (err) {
    const over = isRefusal(err) || (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);
    if (over) {
      const [reason, systemFailure] = isRefusal(err) ? [`Laporan tidak dibuat. ${err.message}`, null] : [SYSTEM_FAILURE, describeFailure(err)];
      await inTransaction((client) => failReport(client, report, reason, systemFailure));
    } else {
      await getPgPool().query("UPDATE report_jobs SET status = 'queued', updated_at = NOW() WHERE id = $1 AND status = 'processing'", [jobId]);
    }
    if (over) reportsTotal.inc({ format, status: 'failed' });
    workerJobsTotal.inc({ worker: 'report', status: 'failed' });
    logger.error({ jobId, err, format, final: over, duration_ms: Date.now() - startTime }, '[report-worker] Report failed');
    // Trying again cannot help someone who may not see the data.
    if (!isRefusal(err)) throw err;
  } finally {
    workerJobDuration.observe({ worker: 'report', job_type: format }, (Date.now() - startTime) / 1000);
  }
}

export function startReportWorker(): Worker<ReportJobData> {
  const worker = new Worker<ReportJobData>(QUEUES.reports, generateReport, { connection: redisConnection(), concurrency: 1 });
  worker.on('error', (err) => logger.error({ err }, '[report-worker] Worker error'));
  logger.info('[report-worker] Started');
  return worker;
}
