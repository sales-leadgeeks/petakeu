import { getPgPool } from '../db/postgres';
import { rangeLabel } from '../reports/report-sections';
import { AppError } from '../utils/app-error';
import { isUniqueViolation } from '../utils/pg-errors';

import { queueReport } from './report-service';
import { queueUpload } from './upload-service';

import type { FailedWork, FailedWorkKind, FailedWorkList } from '../types/failed-work';

/**
 * Work that failed because of the system: a database, storage or mail server
 * that was away for longer than the automatic retries last. The records say so,
 * not the queues, so nothing is forgotten when Redis loses its memory.
 */

const LIST_LIMIT = 200;

interface FailedRow extends Omit<FailedWork, 'failedAt' | 'mayHaveArrived'> {
  failed_at: Date;
  may_have_arrived: boolean;
  from: string | null;
  to: string | null;
}

export async function listFailedWork(): Promise<FailedWorkList> {
  const pool = getPgPool();
  const [failed, waiting] = await Promise.all([
    pool.query<FailedRow>(
      `SELECT * FROM (
         SELECT 'upload' AS kind, w.id::text, w.filename AS title, u.name AS person, w.system_failure AS detail, w.updated_at AS failed_at, FALSE AS may_have_arrived, NULL AS "from", NULL AS "to"
           FROM uploads w LEFT JOIN users u ON u.id::text = w.created_by WHERE w.status = 'failed' AND w.system_failure IS NOT NULL
         UNION ALL
         SELECT 'report', w.id::text, COALESCE(s.name, ''), u.name, w.system_failure, w.updated_at, FALSE, COALESCE(w.period_from, w.period), COALESCE(w.period_to, w.period)
           FROM report_jobs w LEFT JOIN report_schedules s ON s.id = w.schedule_id LEFT JOIN users u ON u.id::text = w.requested_by WHERE w.status = 'failed' AND w.system_failure IS NOT NULL
         UNION ALL
         SELECT 'mail', w.id::text, w.subject, w.recipient, COALESCE(w.last_error, ''), COALESCE(w.claimed_at, w.created_at), w.status = 'unknown', NULL, NULL
           FROM outgoing_mails w WHERE w.status IN ('failed', 'unknown')
         UNION ALL
         SELECT 'webhook', w.id::text, 'Webhook ' || h.name, h.url, COALESCE(w.last_result, ''), COALESCE(w.claimed_at, w.created_at), FALSE, NULL, NULL
           FROM webhook_deliveries w JOIN webhooks h ON h.id = w.webhook_id WHERE w.status = 'failed' AND w.type <> 'ping'
       ) work ORDER BY failed_at DESC, id LIMIT ${LIST_LIMIT}`,
    ),
    pool.query<Record<FailedWorkKind, number>>(
      `SELECT (SELECT COUNT(*) FROM uploads WHERE status IN ('queued', 'processing', 'parsing'))::int AS upload,
              (SELECT COUNT(*) FROM report_jobs WHERE status IN ('queued', 'processing'))::int AS report,
              (SELECT COUNT(*) FROM outgoing_mails WHERE status IN ('waiting', 'sending'))::int AS mail,
              (SELECT COUNT(*) FROM webhook_deliveries WHERE status IN ('waiting', 'sending'))::int AS webhook`,
    ),
  ]);
  return {
    items: failed.rows.map(({ failed_at, may_have_arrived, from, to, title, ...row }) => ({
      ...row,
      title: from && to ? [`Laporan ${rangeLabel(from, to)}`, title].filter(Boolean).join(', ') : title,
      failedAt: failed_at.toISOString(),
      mayHaveArrived: may_have_arrived,
    })),
    waiting: waiting.rows[0],
  };
}

const RESTART: Record<FailedWorkKind, string> = {
  upload: "UPDATE uploads SET status = 'queued', errors = '[]', error_count = 0, system_failure = NULL, requeues = 0, updated_at = NOW() WHERE id = $1 AND status = 'failed' AND system_failure IS NOT NULL",
  report: "UPDATE report_jobs SET status = 'queued', error = NULL, system_failure = NULL, requeues = 0, updated_at = NOW() WHERE id = $1 AND status = 'failed' AND system_failure IS NOT NULL",
  mail: "UPDATE outgoing_mails SET status = 'waiting', attempts = 0, last_error = NULL, next_attempt_at = NOW() WHERE id = $1 AND status IN ('failed', 'unknown')",
  webhook: "UPDATE webhook_deliveries SET status = 'waiting', attempts = 0, last_result = NULL, next_attempt_at = NOW() WHERE id = $1 AND status = 'failed'",
};
const DISMISS: Record<FailedWorkKind, string> = {
  upload: "UPDATE uploads SET system_failure = NULL WHERE id = $1 AND status = 'failed' AND system_failure IS NOT NULL",
  report: "UPDATE report_jobs SET system_failure = NULL WHERE id = $1 AND status = 'failed' AND system_failure IS NOT NULL",
  mail: "UPDATE outgoing_mails SET status = 'dismissed' WHERE id = $1 AND status IN ('failed', 'unknown')",
  webhook: "UPDATE webhook_deliveries SET status = 'dismissed' WHERE id = $1 AND status = 'failed'",
};

/** Someone else was faster, or it is not there. */
async function change(sql: string, id: string): Promise<void> {
  const { rowCount } = await getPgPool().query(sql, [id]);
  if (rowCount === 0) throw new AppError('Pekerjaan ini sudah dicoba lagi atau diabaikan', 409);
}

export async function retryFailedWork(kind: FailedWorkKind, id: string): Promise<void> {
  try {
    await change(RESTART[kind], id);
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError('Berkas yang sama sudah diunggah lagi. Abaikan saja yang ini', 409);
    throw error;
  }
  if (kind === 'upload') await queueUpload(id);
  if (kind === 'report') await queueReport(id);
}

export const dismissFailedWork = (kind: FailedWorkKind, id: string): Promise<void> => change(DISMISS[kind], id);

/** Everything on the list, except mails that may have arrived. Answers how many were started. */
export async function retryAllFailedWork(): Promise<number> {
  const { items } = await listFailedWork();
  let started = 0;
  for (const { kind, id } of items.filter((item) => !item.mayHaveArrived)) {
    try {
      await retryFailedWork(kind, id);
      started += 1;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
    }
  }
  return started;
}
