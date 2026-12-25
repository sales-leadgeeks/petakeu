import { PassThrough } from 'node:stream';

import { Worker, type Job } from 'bullmq';

import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { loadReportData, type ReportData, type ReportQuery } from '../reports/report-data';
import { writeExcelReport } from '../reports/report-excel';
import { writePdfReport } from '../reports/report-pdf';
import { SECTIONS_BY_TYPE } from '../reports/report-sections';
import { SYSTEM_FAILURE, deliverReport, failReport, type FinishedReport } from '../services/report-delivery-service';
import { REPORT_FORMATS } from '../services/report-file-service';
import { assertRequestedRegions, getScopeOfRequester } from '../services/scope-service';
import { storeReportObject } from '../services/storage-service';
import { AppError } from '../utils/app-error';
import { describeFailure } from '../utils/describe-failure';
import { logger } from '../utils/logger';
import { workerJobsTotal, workerJobDuration, reportsTotal } from '../utils/metrics';
import { parseReportBranding } from '../validators/report';

import { QUEUES, redisConnection } from './queues';

import type { AmountBasis, RankingCriterion } from '../types/revenue';
import type { ReportJobData, ReportSummary, ReportType } from '../types/report';

interface ReportRow extends FinishedReport {
  format: keyof typeof REPORT_FORMATS;
  region_ids: string[];
  province_ids: string[];
  revenue_types: string[];
  ranking_criterion: RankingCriterion;
  amount_basis: AmountBasis;
  report_type: ReportType;
  branding: unknown;
}

/** No region at all was chosen: everything the requester may see. */
const chosen = (ids: string[]) => (ids.length > 0 ? ids : undefined);

const queryOf = (row: ReportRow): ReportQuery => ({
  from: row.from, to: row.to, regionIds: chosen(row.region_ids), provinceIds: chosen(row.province_ids), revenueTypes: row.revenue_types,
  amountBasis: row.amount_basis, rankingCriterion: row.ranking_criterion,
});

/** The requester may no longer see what they asked for. */
const isRefusal = (error: unknown): error is AppError => error instanceof AppError && error.statusCode === 403;

function summarize(data: ReportData): ReportSummary {
  return {
    ...data.totals,
    regions: data.regions.length,
    missingData: { expected: data.expected, reported: data.expected - data.missing.length, missing: data.missing.length },
  };
}

export async function generateReport(job: Job<ReportJobData>): Promise<void> {
  const startTime = Date.now();
  const { jobId } = job.data;
  // A job may be delivered twice; a finished report is not made again.
  const { rows } = await getPgPool().query<ReportRow>(
    `UPDATE report_jobs SET status = 'processing', updated_at = NOW() WHERE id = $1 AND status IN ('queued', 'processing')
     RETURNING id::text, requested_by, schedule_id::text, COALESCE(period_from, period) AS from, COALESCE(period_to, period) AS to, format, region_ids, province_ids,
               revenue_types, ranking_criterion, amount_basis, report_type, branding`,
    [jobId],
  );
  const report = rows[0];
  if (!report) return;
  const { format } = report;

  try {
    const { extension, contentType } = REPORT_FORMATS[format];
    // Judged now, not when the report was asked for: regions and roles change.
    const scope = await getScopeOfRequester(report.requested_by);
    const query = queryOf(report);
    assertRequestedRegions(scope, [...(query.regionIds ?? []), ...(query.provinceIds ?? [])]);
    const data = await loadReportData({ ...query, ...(scope.unrestricted ? {} : { scope: scope.regionIds }) });
    const sections = SECTIONS_BY_TYPE[report.report_type];
    const key = `${jobId}.${extension}`;

    // The file is sent to storage while it is being written, so its size never
    // has to fit in memory. If either side fails, the other must stop as well.
    const stream = new PassThrough();
    const generation = format === 'excel'
      ? writeExcelReport(data, sections, stream)
      : writePdfReport(data, sections, stream, { branding: parseReportBranding(report.branding) });
    const stop = (error: unknown) => stream.destroy(error instanceof Error ? error : new Error(String(error)));
    generation.catch(stop);
    const upload = storeReportObject(key, stream, contentType);
    upload.catch(stop);
    await Promise.all([generation, upload]);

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
