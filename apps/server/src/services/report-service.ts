import { getPgPool } from '../db/postgres';
import { reportQueue } from '../jobs/report-worker';

import type {
  ReportActor,
  ReportJob,
  ReportJobData,
  ReportListOptions,
  ReportRequest,
  ReportStatus,
} from '../types/report';

const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 100;
const REPORT_STATUSES: readonly ReportStatus[] = ['queued', 'processing', 'completed', 'failed'];

function isAdmin(actor: ReportActor): boolean {
  return actor.role === 'admin';
}

function rowToJob(row: Record<string, unknown>): ReportJob {
  return {
    jobId: row.id as string,
    period: row.period as string,
    regionIds: row.region_ids as string[],
    format: row.format as ReportJob['format'],
    status: row.status as ReportJob['status'],
    downloadUrl: (row.download_url as string) ?? undefined,
    requestedAt: row.requested_at as string,
    updatedAt: row.updated_at as string,
    expiresAt: row.expires_at as string,
    summary: (row.summary as ReportJob['summary']) ?? undefined,
    periodFrom: (row.period_from as string | null) ?? (row.period as string),
    periodTo: (row.period_to as string | null) ?? (row.period as string),
    provinceIds: Array.isArray(row.province_ids) ? row.province_ids as string[] : [],
    revenueTypes: Array.isArray(row.revenue_types) ? row.revenue_types as string[] : [],
    rankingCriterion: (row.ranking_criterion as ReportJob['rankingCriterion']) ?? 'total',
    amountBasis: (row.amount_basis as ReportJob['amountBasis']) ?? 'gross',
    reportType: (row.report_type as ReportJob['reportType']) ?? 'full',
    requestedBy: (row.requested_by as string | null) ?? undefined,
    errorMessage: (row.error as string | null) ?? undefined,
  };
}

export async function enqueueReport(
  request: ReportRequest,
  actor: Pick<ReportActor, 'sub'>
): Promise<ReportJob> {
  const pool = getPgPool();

  const { rows } = await pool.query(
    `INSERT INTO report_jobs(
       period, period_from, period_to, region_ids, province_ids, format,
       ranking_criterion, amount_basis, report_type, status, requested_by, revenue_types
     )
     VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, 'queued', $10, $11)
     RETURNING *`,
    [
      request.period,
      request.periodFrom ?? request.period,
      request.periodTo ?? request.period,
      request.regionIds,
      request.provinceIds ?? [],
      request.format,
      request.rankingCriterion ?? 'total',
      request.amountBasis ?? 'gross',
      request.reportType ?? 'full',
      actor.sub,
      request.revenueTypes ?? [],
    ]
  );
  const job = rowToJob(rows[0]);

  // Enqueue generation job
  const queueData: ReportJobData = {
    jobId: job.jobId,
    period: request.period,
    regionIds: request.regionIds,
    format: request.format,
    periodFrom: request.periodFrom,
    periodTo: request.periodTo,
    provinceIds: request.provinceIds,
    revenueTypes: request.revenueTypes,
    rankingCriterion: request.rankingCriterion,
    amountBasis: request.amountBasis,
    reportType: request.reportType,
  };
  if (request.format === 'pdf' && request.branding) {
    queueData.branding = request.branding;
  }

  await reportQueue.add('generate-report', queueData, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 3000 },
  });

  return job;
}

/**
 * Lists report jobs visible to the actor. Admins see every job (including
 * legacy rows with no requester and scheduler rows); everyone else sees only
 * the jobs they requested.
 */
export async function listReports(
  actor: ReportActor,
  options: ReportListOptions = {}
): Promise<ReportJob[]> {
  const pool = getPgPool();
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (!isAdmin(actor)) {
    values.push(actor.sub);
    conditions.push(`requested_by = $${values.length}`);
  }
  if (options.status && REPORT_STATUSES.includes(options.status)) {
    values.push(options.status);
    conditions.push(`status = $${values.length}`);
  }

  const requestedLimit = options.limit ?? DEFAULT_LIST_LIMIT;
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), MAX_LIST_LIMIT)
    : DEFAULT_LIST_LIMIT;
  values.push(limit);

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')} ` : '';
  const { rows } = await pool.query(
    `SELECT * FROM report_jobs ${where}ORDER BY requested_at DESC LIMIT $${values.length}`,
    values
  );
  return rows.map(rowToJob);
}

/**
 * Returns a job only when the actor may see it: admins see any job, others
 * only their own (a foreign, legacy or scheduler job is reported as missing).
 */
export async function getReport(jobId: string, actor: ReportActor): Promise<ReportJob | undefined> {
  const pool = getPgPool();
  const { rows } = await pool.query(
    'SELECT * FROM report_jobs WHERE id = $1',
    [jobId]
  );
  if (!rows.length) return undefined;
  const row = rows[0] as Record<string, unknown>;
  if (!isAdmin(actor) && row.requested_by !== actor.sub) return undefined;
  return rowToJob(row);
}

export const reportService = { enqueueReport, listReports, getReport };
