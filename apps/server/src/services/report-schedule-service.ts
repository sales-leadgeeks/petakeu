import { createHash } from 'node:crypto';

import { recipientDomains } from '../config/recipient-domains';
import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';
import { isForeignKeyViolation } from '../utils/pg-errors';
import { logger } from '../utils/logger';

import { isMailConfigured } from './mailer';
import { notify } from './notification-service';
import { nextRun, reportedPeriod, type ScheduleTime } from './report-schedule-time';
import { insertReport, queueReport } from './report-service';
import { assertAllowedRecipients } from './schedule-recipients';

import type { Queryable } from '../types/database';
import type { ReportActor } from '../types/report';
import type { ReportSchedule, ReportScheduleOptions } from '../types/report-schedule';
import type { ReportScheduleInput } from '../validators/report-schedule';

const SELECT = `
  SELECT s.id::text, s.name, s.cadence, s.day, to_char(s.time_of_day, 'HH24:MI') AS time, s.timezone, s.recipients, s.format, s.region_ids::text[], s.province_ids::text[],
         s.revenue_types, s.ranking_criterion, s.amount_basis, s.report_type, s.template_id::text, t.name AS template_name, s.enabled, s.next_run_at, s.last_run_at, s.last_status, s.last_error,
         u.id::text AS owner_id, u.name AS owner_name, u.email AS owner_email, u.role AS owner_role, u.disabled_at IS NOT NULL AS owner_disabled
    FROM report_schedules s JOIN users u ON u.id = s.owner_id LEFT JOIN report_templates t ON t.id = s.template_id`;

interface ScheduleRow extends ScheduleTime {
  id: string;
  name: string;
  recipients: string[];
  format: 'pdf' | 'excel';
  region_ids: string[];
  province_ids: string[];
  revenue_types: string[];
  ranking_criterion: ReportScheduleInput['rankingCriterion'];
  amount_basis: ReportScheduleInput['amountBasis'];
  report_type: ReportScheduleInput['reportType'];
  template_id: string | null;
  template_name: string | null;
  enabled: boolean;
  next_run_at: Date;
  last_run_at: Date | null;
  last_status: ReportSchedule['lastStatus'];
  last_error: string | null;
  owner_id: string;
  owner_name: string;
  owner_email: string;
  owner_role: string;
  owner_disabled: boolean;
}

const toSchedule = (row: ScheduleRow): ReportSchedule => ({
  id: row.id, name: row.name, cadence: row.cadence, day: row.day, time: row.time, timezone: row.timezone, recipients: row.recipients, format: row.format,
  regionIds: row.region_ids, provinceIds: row.province_ids, revenueTypes: row.revenue_types, rankingCriterion: row.ranking_criterion, amountBasis: row.amount_basis,
  reportType: row.report_type, templateId: row.template_id, templateName: row.template_name, enabled: row.enabled, owner: { id: row.owner_id, name: row.owner_name },
  nextRunAt: row.next_run_at.toISOString(), lastRunAt: row.last_run_at?.toISOString() ?? null, lastStatus: row.last_status, lastError: row.last_error,
});

export const scheduleOptions = (): ReportScheduleOptions => ({ mailConfigured: isMailConfigured(), recipientDomains: recipientDomains() });

/** The own schedules; administrators see everyone's. */
export async function listSchedules(actor: ReportActor): Promise<ReportSchedule[]> {
  const { rows } = await getPgPool().query<ScheduleRow>(`${SELECT} WHERE $1 OR s.owner_id::text = $2 ORDER BY s.name, s.id LIMIT 500`, [actor.role === 'admin', actor.sub]);
  return rows.map(toSchedule);
}

async function getOwn(db: Queryable, id: string, actor: ReportActor): Promise<ScheduleRow> {
  const { rows } = await db.query<ScheduleRow>(`${SELECT} WHERE s.id::text = $1 AND ($2 OR s.owner_id::text = $3) FOR UPDATE OF s`, [id, actor.role === 'admin', actor.sub]);
  if (!rows[0]) throw new AppError('Jadwal laporan tidak ditemukan', 404);
  return rows[0];
}

const columnsOf = (input: ReportScheduleInput, nextRunAt: Date) => [
  input.name, input.cadence, input.day, input.time, input.timezone, input.recipients, input.format, input.regionIds, input.provinceIds, input.revenueTypes,
  input.rankingCriterion, input.amountBasis, input.reportType, input.templateId, input.enabled, nextRunAt,
];

const refuseUnknownTemplate = (error: unknown): never => {
  if (isForeignKeyViolation(error)) throw new AppError('Templat laporan tidak ditemukan', 400, { code: 'TEMPLATE' });
  throw error;
};

/** The caller has checked that the regions are within the owner's limits. */
export async function createSchedule(input: ReportScheduleInput, actor: ReportActor): Promise<ReportSchedule> {
  return inTransaction(async (client) => {
    const owner = await client.query<{ email: string }>('SELECT email FROM users WHERE id::text = $1', [actor.sub]);
    if (!owner.rows[0]) throw new AppError('Jadwal laporan memerlukan akun', 409);
    assertAllowedRecipients(input.recipients, owner.rows[0].email);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO report_schedules(name, cadence, day, time_of_day, timezone, recipients, format, region_ids, province_ids, revenue_types,
                                    ranking_criterion, amount_basis, report_type, template_id, enabled, next_run_at, owner_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id::text`,
      [...columnsOf(input, nextRun(input, new Date())), actor.sub],
    ).catch(refuseUnknownTemplate);
    return toSchedule(await getOwn(client, rows[0].id, actor));
  });
}

export async function updateSchedule(id: string, input: ReportScheduleInput, actor: ReportActor): Promise<ReportSchedule> {
  return inTransaction(async (client) => {
    const before = await getOwn(client, id, actor);
    assertAllowedRecipients(input.recipients, before.owner_email);
    // A run that is due but has not started yet is not skipped by, say, a new name.
    const sameTime = before.enabled && (['cadence', 'day', 'time', 'timezone'] as const).every((field) => before[field] === input[field]);
    await client.query(
      `UPDATE report_schedules SET name = $1, cadence = $2, day = $3, time_of_day = $4, timezone = $5, recipients = $6, format = $7, region_ids = $8, province_ids = $9,
              revenue_types = $10, ranking_criterion = $11, amount_basis = $12, report_type = $13, template_id = $14, enabled = $15, next_run_at = $16, retry_at = NULL, updated_at = NOW()
        WHERE id = $17`,
      [...columnsOf(input, sameTime ? before.next_run_at : nextRun(input, new Date())), id],
    ).catch(refuseUnknownTemplate);
    return toSchedule(await getOwn(client, id, actor));
  });
}

/** Whose limits decide about the regions: an administrator may edit someone else's schedule. */
export async function ownerOfSchedule(id: string, actor: ReportActor): Promise<{ id: string; role: string }> {
  const row = await inTransaction((client) => getOwn(client, id, actor));
  return { id: row.owner_id, role: row.owner_role };
}

export async function deleteSchedule(id: string, actor: ReportActor): Promise<void> {
  await inTransaction(async (client) => {
    await getOwn(client, id, actor);
    await client.query('DELETE FROM report_schedules WHERE id = $1', [id]);
  });
}

/** The same schedule and moment always give the same report, so a run that is started twice makes one. */
function reportIdOf(scheduleId: string, runAt: Date): string {
  const hex = createHash('sha256').update(`petakeu:schedule:${scheduleId}:${runAt.toISOString()}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * A monthly run that starts late still reports the month it was due for. A
 * weekly one shows the month so far, and only the latest is of use.
 */
async function startRun(client: Queryable, row: ScheduleRow, now: Date, scheduledFor?: Date): Promise<string | null> {
  const period = reportedPeriod(row, row.cadence === 'monthly' ? scheduledFor ?? now : now);
  const job = await insertReport(client, {
    period, periodFrom: period, periodTo: period, regionIds: row.region_ids, provinceIds: row.province_ids, format: row.format, revenueTypes: row.revenue_types,
    rankingCriterion: row.ranking_criterion, amountBasis: row.amount_basis, reportType: row.report_type, templateId: row.template_id ?? undefined,
  }, { requestedBy: row.owner_id, scheduleId: row.id, scheduledFor, id: scheduledFor ? reportIdOf(row.id, scheduledFor) : undefined });
  await client.query("UPDATE report_schedules SET last_run_at = NOW(), last_status = 'running', last_error = NULL WHERE id = $1", [row.id]);
  return job?.jobId ?? null;
}

/** Makes and sends the report now, besides its regular times. */
export async function runScheduleNow(id: string, actor: ReportActor): Promise<{ reportId: string }> {
  const reportId = await inTransaction(async (client) => {
    const row = await getOwn(client, id, actor);
    if (row.owner_disabled || row.owner_role === 'viewer') throw new AppError('Pemilik jadwal ini tidak lagi dapat membuat laporan terjadwal', 409);
    return startRun(client, row, new Date());
  });
  await queueReport(reportId!);
  return { reportId: reportId! };
}

async function stop(client: Queryable, row: ScheduleRow): Promise<void> {
  const reason = row.owner_disabled ? 'Jadwal dihentikan karena akun pemiliknya dinonaktifkan' : 'Jadwal dihentikan karena pemiliknya tidak lagi berperan sebagai operator';
  await client.query("UPDATE report_schedules SET enabled = FALSE, last_status = 'failed', last_error = $2 WHERE id = $1", [row.id, reason]);
  await notify(client, { roles: ['admin'] }, {
    kind: 'schedule', title: `Jadwal laporan "${row.name}" dihentikan`, body: `${reason} (${row.owner_name}).`, link: '/reports?tab=jadwal',
    dedupeKey: `stopped:${row.id}:${row.next_run_at.toISOString()}`,
  });
}

/** Handles one schedule that is due. Null when there is none left. */
async function runNextDue(now: Date): Promise<{ reportId: string | null } | null> {
  let current: ScheduleRow | undefined;
  try {
    return await inTransaction(async (client) => {
      const { rows } = await client.query<ScheduleRow>(`${SELECT} WHERE s.enabled AND s.next_run_at <= $1 AND (s.retry_at IS NULL OR s.retry_at <= $1) ORDER BY s.next_run_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED`, [now]);
      current = rows[0];
      if (!current) return null;
      if (current.owner_disabled || current.owner_role === 'viewer') {
        await stop(client, current);
        return { reportId: null };
      }
      const reportId = await startRun(client, current, now, current.next_run_at);
      await client.query('UPDATE report_schedules SET next_run_at = $2, retry_at = NULL WHERE id = $1', [current.id, nextRun(current, current.cadence === 'monthly' ? current.next_run_at : now)]);
      return { reportId };
    });
  } catch (err) {
    if (!current) throw err;
    // One broken schedule must not keep the others waiting, nor be tried every minute.
    logger.error({ err, scheduleId: current.id }, '[schedules] Run could not be started');
    await getPgPool().query(
      "UPDATE report_schedules SET last_status = 'failed', last_error = 'Laporan gagal dimulai karena gangguan sistem', retry_at = $2::timestamptz + INTERVAL '1 hour' WHERE id = $1",
      [current.id, now],
    );
    return { reportId: null };
  }
}

/**
 * Starts every schedule whose time has come. Rows are locked, so several
 * processes share the work, and a run missed while the server was down happens
 * once per month it is due for. Limits on regions are judged by the worker that makes the report.
 */
export async function runDueSchedules(now: Date = new Date()): Promise<number> {
  let started = 0;
  for (let run = await runNextDue(now); run; run = await runNextDue(now)) {
    if (!run.reportId) continue;
    await queueReport(run.reportId);
    started += 1;
  }
  if (started > 0) logger.info({ reports: started }, '[schedules] Scheduled reports started');
  return started;
}
