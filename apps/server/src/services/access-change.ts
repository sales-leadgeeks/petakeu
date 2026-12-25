import { expandScope } from './scope-service';

import type { Queryable } from '../types/database';

/**
 * Call after the role, the regions or the status of an account changed, in the
 * same transaction. Messages and tasks about regions the person may no longer
 * see must not stay in their hands.
 */
export async function withdrawLostAccess(db: Queryable, userId: string): Promise<void> {
  const { rows } = await db.query<{ role: string; disabled: boolean; regions: string[] }>(
    `SELECT u.role, u.disabled_at IS NOT NULL AS disabled, ARRAY(SELECT s.region_id::text FROM user_region_scopes s WHERE s.user_sub = u.id::text) AS regions
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  const { role, disabled, regions } = rows[0];
  const everywhere = role === 'admin' || regions.length === 0;
  await db.query(
    'UPDATE fiscal_alert_events SET assigned_to = NULL WHERE assigned_to = $1 AND ($2 OR NOT ($3 OR region_id = ANY($4::uuid[])))',
    [userId, disabled || role === 'viewer', everywhere, everywhere ? [] : await expandScope(regions, db)],
  );
  // What remains assigned is still on the page with alerts.
  await db.query("DELETE FROM notifications WHERE user_id = $1 AND kind = 'alert_assigned' AND ($2 OR NOT $3)", [userId, disabled || role === 'viewer', everywhere]);
  await db.query("DELETE FROM outgoing_mails WHERE user_id = $1 AND status = 'waiting' AND ($2 OR kind IN ('alert_assigned', 'alert_digest'))", [userId, disabled]);
}
