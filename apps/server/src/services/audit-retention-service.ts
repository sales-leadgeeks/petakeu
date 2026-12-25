import { auditRetentionDays } from '../config/audit-retention';
import { getPgPool } from '../db/postgres';

import { logAudit } from './audit-service';

const BATCH = 10_000;

/** Removes entries past their retention, in small steps, and records that it did. */
export async function purgeAuditLogs(): Promise<number> {
  const days = auditRetentionDays();
  if (days === null) return 0;
  const client = await getPgPool().connect();
  let removed = 0;
  let before = '';
  try {
    const { rows } = await client.query<{ before: string }>("SELECT (NOW() - make_interval(days => $1))::text AS before", [days]);
    before = rows[0].before;
    for (;;) {
      await client.query('BEGIN');
      await client.query("SET LOCAL petakeu.audit_retention = 'on'");
      const { rowCount } = await client.query(
        `DELETE FROM audit_logs WHERE id = ANY(ARRAY(
           SELECT id FROM audit_logs WHERE timestamp < $1::timestamptz ORDER BY timestamp LIMIT ${BATCH} FOR UPDATE SKIP LOCKED))`,
        [before],
      );
      await client.query('COMMIT');
      removed += rowCount ?? 0;
      if ((rowCount ?? 0) < BATCH) break;
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
    if (removed > 0) {
      await logAudit({
        event: 'audit_logs.retention', action: 'delete', endpoint: 'maintenance', method: 'JOB', user_id: 'system:maintenance',
        resource: 'audit_logs', details: { removed, before, retentionDays: days },
      });
    }
  }
  return removed;
}
