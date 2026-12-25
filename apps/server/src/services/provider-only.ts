import { loadOidcConfig } from '../config/oidc';
import { getPgPool } from '../db/postgres';

import type { Queryable } from '../types/database';

/**
 * People who come through the provider come through it always. Otherwise someone whom the provider has let go, or
 * lowered, would go on with their password here. An account that was never connected keeps its password, for the day
 * on which the provider does not answer. Returns the provider's name, or null when a password counts.
 */
export async function onlyThroughProvider(userId: string, db: Queryable = getPgPool()): Promise<string | null> {
  const sso = loadOidcConfig();
  if (!sso || sso.allowPasswords) return null;
  const { rowCount } = await db.query('SELECT 1 FROM user_identities WHERE user_id::text = $1 LIMIT 1', [userId]);
  return rowCount ? sso.label : null;
}
