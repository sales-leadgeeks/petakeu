import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { periodLabel } from '../reports/report-sections';
import { AppError } from '../utils/app-error';

import { notify } from './notification-service';
import { getUserScope } from './scope-service';

import type { Alert, AlertAssignee, AlertListOptions, AlertPage } from '../types/alert';
import type { Queryable } from '../types/database';
import type { ScopeActor } from '../types/approval';
import type { UserScope } from '../types/scope';

/** Alerts as something to work through. Everyone sees only those of their own regions. */

const PAGE = 25;

const SELECT = `
  SELECT e.id::text, e.region_id::text AS "regionId", r.name AS "regionName", p.name AS "provinceName", to_char(e.period, 'YYYY-MM') AS period, e.category, e.irf::float8 AS irf,
         ARRAY(SELECT jsonb_array_elements_text(e.reasons)) AS reasons, e.created_at AS "createdAt", e.status, e.status_note AS "statusNote", e.status_changed_at AS "statusChangedAt",
         COALESCE(c.name, CASE WHEN e.status_changed_by LIKE 'system:%' THEN 'Sistem' END) AS "statusChangedBy",
         CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('id', a.id, 'name', a.name) END AS assignee,
         EXISTS (SELECT 1 FROM alert_reads read WHERE read.alert_id = e.id AND read.user_id::text = $1) AS read
    FROM fiscal_alert_events e
    JOIN regions r ON r.id = e.region_id
    LEFT JOIN regions p ON p.id = r.parent_id
    LEFT JOIN users a ON a.id = e.assigned_to
    LEFT JOIN users c ON c.id::text = e.status_changed_by`;

const within = (scope: UserScope, values: unknown[], alias = 'e') => (scope.unrestricted ? 'TRUE' : `${alias}.region_id = ANY($${values.push(scope.regionIds)}::uuid[])`);

export async function listAlerts(userId: string, scope: UserScope, options: AlertListOptions): Promise<AlertPage> {
  const values: unknown[] = [userId];
  const conditions = [within(scope, values)];
  if (options.category) conditions.push(`e.category = $${values.push(options.category)}`);
  if (options.period) conditions.push(`e.period = ($${values.push(options.period)} || '-01')::date`);
  if (options.unread) conditions.push('NOT EXISTS (SELECT 1 FROM alert_reads read WHERE read.alert_id = e.id AND read.user_id::text = $1)');
  if (options.assigned === 'me') conditions.push('e.assigned_to::text = $1');
  const base = conditions.join(' AND ');
  const counted = await getPgPool().query<{ status: Alert['status']; total: number }>(
    `SELECT e.status, COUNT(*)::int AS total FROM fiscal_alert_events e WHERE ($1::text IS NOT NULL) AND ${base} GROUP BY e.status`, values,
  );
  const counts = { open: 0, acknowledged: 0, closed: 0, ...Object.fromEntries(counted.rows.map((row) => [row.status, row.total])) };
  const total = options.status ? counts[options.status] : counts.open + counts.acknowledged + counts.closed;
  if (options.status) conditions.push(`e.status = $${values.push(options.status)}`);
  const { rows } = await getPgPool().query<Alert>(
    `${SELECT} WHERE ${conditions.join(' AND ')} ORDER BY e.created_at DESC, (e.category = 'red') DESC, e.irf DESC, e.id LIMIT ${PAGE} OFFSET $${values.push((options.page - 1) * PAGE)}`,
    values,
  );
  return { items: rows, counts, total, page: options.page, pageSize: PAGE };
}

/** Open alerts this person has not looked at yet. */
export async function countUnreadAlerts(userId: string, scope: UserScope): Promise<number> {
  const values: unknown[] = [userId];
  const { rows } = await getPgPool().query<{ unread: number }>(
    `SELECT COUNT(*)::int AS unread FROM fiscal_alert_events e
      WHERE e.status = 'open' AND ${within(scope, values)} AND NOT EXISTS (SELECT 1 FROM alert_reads read WHERE read.alert_id = e.id AND read.user_id::text = $1)`,
    values,
  );
  return rows[0].unread;
}

/** Without ids: every open alert. */
export async function markAlertsRead(userId: string, scope: UserScope, ids?: readonly string[]): Promise<void> {
  const values: unknown[] = [userId];
  const which = ids ? `e.id = ANY($${values.push(ids)}::uuid[])` : "e.status = 'open'";
  await getPgPool().query(`INSERT INTO alert_reads(user_id, alert_id) SELECT u.id, e.id FROM users u CROSS JOIN fiscal_alert_events e WHERE u.id::text = $1 AND ${which} AND ${within(scope, values)} ON CONFLICT DO NOTHING`, values);
}

async function lockAlert(client: Queryable, id: string, actor: ScopeActor): Promise<Alert> {
  const values: unknown[] = [actor.id, id];
  const scope = await getUserScope(actor, client);
  const { rows } = await client.query<Alert>(`${SELECT} WHERE e.id::text = $2 AND ${within(scope, values)} FOR UPDATE OF e`, values);
  // The same answer for an alert that does not exist and one about another region.
  if (!rows[0]) throw new AppError('Peringatan tidak ditemukan', 404);
  return rows[0];
}

async function changeStatus(id: string, actor: ScopeActor, status: Alert['status'], from: ReadonlyArray<Alert['status']>, note: string | null, refusal: string): Promise<Alert> {
  return inTransaction(async (client) => {
    const alert = await lockAlert(client, id, actor);
    if (!from.includes(alert.status)) throw new AppError(refusal, 409);
    await client.query('UPDATE fiscal_alert_events SET status = $2, status_note = $3, status_changed_by = $4, status_changed_at = NOW() WHERE id = $1', [id, status, note, actor.id]);
    // Whoever answers an alert has read it. Reopened, it is new to everyone else.
    if (status === 'open') await client.query('DELETE FROM alert_reads WHERE alert_id = $1 AND user_id::text <> $2', [id, actor.id]);
    await client.query('INSERT INTO alert_reads(user_id, alert_id) SELECT id, $1 FROM users WHERE id::text = $2 ON CONFLICT DO NOTHING', [id, actor.id]);
    return lockAlert(client, id, actor);
  });
}

export const acknowledgeAlert = (id: string, actor: ScopeActor, note: string | null) =>
  changeStatus(id, actor, 'acknowledged', ['open'], note, 'Peringatan ini sudah ditindaklanjuti');
export const reopenAlert = (id: string, actor: ScopeActor, note: string | null) =>
  changeStatus(id, actor, 'open', ['acknowledged', 'closed'], note, 'Peringatan ini masih terbuka');

/** People who can work on the alert's region. */
async function assigneesFor(db: Queryable, regionId: string): Promise<AlertAssignee[]> {
  const { rows } = await db.query<AlertAssignee & { role: 'operator' | 'admin' }>("SELECT id::text, name, role FROM users WHERE disabled_at IS NULL AND role IN ('operator', 'admin') ORDER BY name, id");
  const able = [];
  for (const { id, name, role } of rows) {
    const scope = await getUserScope({ id, role }, db);
    if (scope.unrestricted || scope.regionIds.includes(regionId)) able.push({ id, name });
  }
  return able;
}

export async function listAssignees(id: string, actor: ScopeActor): Promise<AlertAssignee[]> {
  return inTransaction(async (client) => assigneesFor(client, (await lockAlert(client, id, actor)).regionId));
}

/** `null` takes the alert away from whoever has it. */
export async function assignAlert(id: string, actor: ScopeActor, userId: string | null): Promise<Alert> {
  return inTransaction(async (client) => {
    const alert = await lockAlert(client, id, actor);
    if (userId && !(await assigneesFor(client, alert.regionId)).some((person) => person.id === userId)) {
      throw new AppError('Orang ini tidak dapat menangani wilayah tersebut', 400, { code: 'ASSIGNEE' });
    }
    await client.query('UPDATE fiscal_alert_events SET assigned_to = $2 WHERE id = $1', [id, userId]);
    if (userId && userId !== alert.assignee?.id) {
      await notify(client, { ids: [userId], except: actor.id }, {
        kind: 'alert_assigned',
        title: `Peringatan untuk ${alert.regionName} ditugaskan kepada Anda`,
        body: `${alert.regionName} berstatus ${alert.category === 'red' ? 'Merah' : 'Oranye'} (skor ${Math.round(alert.irf)}) pada ${periodLabel(alert.period)}.`,
        link: `/alerts?milik=saya`,
      });
    }
    return lockAlert(client, id, actor);
  });
}
