import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { MAX_REQUEUES, VANISHED, getQueue, isOnItsWay, putInQueue } from '../jobs/queues';
import { hasMinimumRole } from '../middleware/auth';
import { AppError } from '../utils/app-error';
import { logger } from '../utils/logger';

import { SYSTEM_FAILURE, failReport, type FinishedReport } from './report-delivery-service';
import { assertRequestedRegions } from './scope-service';

import type { ReportActor, ReportJob, ReportListOptions, ReportRequest, ReportStatus } from '../types/report';
import type { Queryable } from '../types/database';
import type { UserScope } from '../types/scope';

const MAX_LIST_LIMIT = 100;
const REPORT_STATUSES: readonly ReportStatus[] = ['queued', 'processing', 'completed', 'failed'];

export function rowToJob(row: Record<string, unknown>): ReportJob {
  return {
    jobId: row.id as string,
    period: row.period as string,
    regionIds: row.region_ids as string[],
    format: row.format as ReportJob['format'],
    status: row.status as ReportJob['status'],
    fileAvailable: row.status === 'completed' && row.file_key !== null && new Date(row.expires_at as string) > new Date(),
    requestedAt: row.requested_at as string,
    updatedAt: row.updated_at as string,
    expiresAt: row.expires_at as string,
    summary: (row.summary as ReportJob['summary']) ?? undefined,
    periodFrom: (row.period_from as string | null) ?? (row.period as string),
    periodTo: (row.period_to as string | null) ?? (row.period as string),
    provinceIds: (row.province_ids as string[] | null) ?? [],
    revenueTypes: (row.revenue_types as string[] | null) ?? [],
    rankingCriterion: (row.ranking_criterion as ReportJob['rankingCriterion']) ?? 'total',
    amountBasis: (row.amount_basis as ReportJob['amountBasis']) ?? 'gross',
    reportType: (row.report_type as ReportJob['reportType']) ?? 'full',
    requestedBy: (row.requested_by as string | null) ?? undefined,
    errorMessage: (row.error as string | null) ?? undefined,
    scheduleId: (row.schedule_id as string | null) ?? undefined,
    scheduleName: (row.schedule_name as string | null) ?? undefined,
    templateId: (row.template_id as string | null) ?? undefined,
    templateName: (row.template_name as string | null) ?? undefined,
  };
}

/** Writes the report down. Null when one with this id exists already. */
export async function insertReport(
  db: Queryable,
  request: ReportRequest,
  by: { requestedBy: string; id?: string; scheduleId?: string; scheduledFor?: Date },
): Promise<ReportJob | null> {
  const { rows } = await db.query(
    `INSERT INTO report_jobs(
       id, period, period_from, period_to, region_ids, province_ids, format, ranking_criterion, amount_basis, report_type, revenue_types,
       status, requested_by, branding, template_id, schedule_id, scheduled_for)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'queued', $12, $13, $14, $15, $16)
     ON CONFLICT (id) DO NOTHING RETURNING *`,
    [
      by.id ?? null, request.period, request.periodFrom ?? request.period, request.periodTo ?? request.period, request.regionIds, request.provinceIds ?? [],
      request.format, request.rankingCriterion ?? 'total', request.amountBasis ?? 'gross', request.reportType ?? 'full', request.revenueTypes ?? [],
      by.requestedBy, request.branding ? JSON.stringify(request.branding) : null, request.templateId ?? null, by.scheduleId ?? null, by.scheduledFor ?? null,
    ],
  );
  return rows.length > 0 ? rowToJob(rows[0]) : null;
}

/** Asks a worker to make the report. When Redis is away, `requeueLostReports` does it later. */
export async function queueReport(jobId: string): Promise<void> {
  try {
    await putInQueue(getQueue('reports'), 'generate-report', jobId, { jobId });
  } catch (err) {
    logger.error({ err, jobId }, '[reports] Queue unavailable; the report will be queued later');
  }
}

export async function enqueueReport(request: ReportRequest, actor: Pick<ReportActor, 'sub'>): Promise<ReportJob> {
  const job = await insertReport(getPgPool(), request, { requestedBy: actor.sub });
  await queueReport(job!.jobId);
  return job!;
}

/** Puts back reports that wait in the database but not in the queue. */
export async function requeueLostReports(): Promise<number> {
  const { rows } = await getPgPool().query<FinishedReport & { requeues: number }>(
    `SELECT id::text, requested_by, schedule_id::text, COALESCE(period_from, period) AS from, COALESCE(period_to, period) AS to, requeues
       FROM report_jobs WHERE status IN ('queued', 'processing') AND updated_at < NOW() - INTERVAL '5 minutes' ORDER BY updated_at LIMIT 200`,
  );
  let lost = 0;
  for (const report of rows) {
    if (report.requeues >= MAX_REQUEUES && !(await isOnItsWay(getQueue('reports'), report.id))) {
      await inTransaction((client) => failReport(client, report, SYSTEM_FAILURE, VANISHED));
    } else if (await putInQueue(getQueue('reports'), 'generate-report', report.id, { jobId: report.id })) {
      await getPgPool().query('UPDATE report_jobs SET requeues = requeues + 1 WHERE id = $1', [report.id]);
      lost += 1;
    }
  }
  if (lost > 0) logger.warn({ lost }, '[reports] Lost reports queued again');
  return lost;
}

/** Templates carry the letterhead and signature of the agency. */
export function assertMayUseTemplates(role: string | undefined): void {
  if (!hasMinimumRole(role, 'operator')) throw new AppError('Templat laporan hanya untuk operator dan admin', 403);
}

/** The same report again, with today's figures, for whoever asks. Undefined when they cannot see the original. */
export async function repeatReport(id: string, actor: ReportActor, scope: UserScope): Promise<ReportJob | undefined> {
  const original = await getReport(id, actor, scope);
  if (!original) return undefined;
  if (original.templateId) assertMayUseTemplates(actor.role);
  assertRequestedRegions(scope, [...original.regionIds, ...(original.provinceIds ?? [])]);
  const { rows } = await getPgPool().query(
    `INSERT INTO report_jobs(period, period_from, period_to, region_ids, province_ids, format, ranking_criterion, amount_basis, report_type, revenue_types, branding, template_id, status, requested_by)
     SELECT period, period_from, period_to, region_ids, province_ids, format, ranking_criterion, amount_basis, report_type, revenue_types, branding, template_id, 'queued', $2
       FROM report_jobs WHERE id = $1 RETURNING *`,
    [id, actor.sub],
  );
  const job = rowToJob(rows[0]);
  await queueReport(job.jobId);
  return job;
}

const SELECT_JOB = `SELECT j.*, s.name AS schedule_name, t.name AS template_name FROM report_jobs j
  LEFT JOIN report_schedules s ON s.id = j.schedule_id LEFT JOIN report_templates t ON t.id = j.template_id`;

/**
 * Admins see every job. Everyone else sees the jobs they requested, except
 * finished ones about regions they have lost since.
 */
function visibleTo(actor: ReportActor, scope: UserScope, values: unknown[]): string[] {
  if (actor.role === 'admin') return [];
  const conditions = [`j.requested_by = $${values.push(actor.sub)}`];
  if (!scope.unrestricted) conditions.push(`(j.status <> 'completed' OR j.scope_region_ids <@ $${values.push(scope.regionIds)}::uuid[])`);
  return conditions;
}

export async function listReports(actor: ReportActor, scope: UserScope, options: ReportListOptions = {}): Promise<ReportJob[]> {
  const values: unknown[] = [];
  const conditions = visibleTo(actor, scope, values);
  if (options.status && REPORT_STATUSES.includes(options.status)) conditions.push(`j.status = $${values.push(options.status)}`);
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? MAX_LIST_LIMIT), 1), MAX_LIST_LIMIT);
  const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await getPgPool().query(`${SELECT_JOB}${where} ORDER BY j.requested_at DESC LIMIT $${values.push(limit)}`, values);
  return rows.map(rowToJob);
}

/** A job the actor may not see is reported as missing. */
export async function getReport(jobId: string, actor: ReportActor, scope: UserScope): Promise<ReportJob | undefined> {
  const values: unknown[] = [jobId];
  const { rows } = await getPgPool().query(`${SELECT_JOB} WHERE ${['j.id::text = $1', ...visibleTo(actor, scope, values)].join(' AND ')}`, values);
  return rows.length > 0 ? rowToJob(rows[0]) : undefined;
}

export const reportService = { enqueueReport, listReports, getReport, repeatReport };
