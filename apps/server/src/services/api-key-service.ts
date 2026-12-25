import { getPgPool } from '../db/postgres';
import { logger } from '../utils/logger';
import { hashSecret, newSecret } from '../utils/secure-token';

import { notify } from './notification-service';
import { scopeOfRegions } from './scope-service';
import { assertRegionsExist, regionsJson } from './user-service';

import type { CreateApiKeyInput } from '../validators/integration';
import type { ApiKey, ApiPermission } from '../types/integration';
import type { UserScope } from '../types/scope';

/** Makes a leaked key recognisable, for people and for secret scanners. */
const KEY_PREFIX = 'petakeu_';
const EXPIRY_NOTICE_DAYS = 14;

const KEY_SELECT = `
  SELECT k.id::text, k.name, k.hint, k.permissions, k.requests_per_minute AS "requestsPerMinute", ${regionsJson('SELECT unnest(k.region_ids)')} AS regions,
         user_display_name(k.created_by) AS "createdBy",
         EXISTS (SELECT 1 FROM users u WHERE u.id::text = k.created_by AND u.disabled_at IS NOT NULL) AS "creatorDisabled",
         k.created_at AS "createdAt", k.expires_at AS "expiresAt", k.last_used_at AS "lastUsedAt",
         CASE WHEN k.revoked_at IS NOT NULL THEN 'revoked' WHEN k.expires_at <= NOW() THEN 'expired' ELSE 'active' END AS status
    FROM api_keys k`;

export async function listApiKeys(): Promise<ApiKey[]> {
  const { rows } = await getPgPool().query<ApiKey>(`${KEY_SELECT} ORDER BY (k.revoked_at IS NULL AND k.expires_at > NOW()) DESC, k.created_at DESC, k.id`);
  return rows;
}

/** `key` is in this answer only. */
export async function createApiKey(input: CreateApiKeyInput, actorId: string): Promise<{ apiKey: ApiKey; key: string }> {
  const regionIds = [...new Set(input.regionIds)];
  await assertRegionsExist(getPgPool(), regionIds);
  const key = `${KEY_PREFIX}${newSecret()}`;
  const { rows } = await getPgPool().query<{ id: string }>(
    `INSERT INTO api_keys(name, key_hash, hint, permissions, region_ids, requests_per_minute, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5::uuid[], $6, NOW() + make_interval(days => $7), $8) RETURNING id::text`,
    [input.name, hashSecret(key), key.slice(-4), [...new Set(input.permissions)], regionIds, input.requestsPerMinute, input.expiresInDays, actorId],
  );
  const { rows: created } = await getPgPool().query<ApiKey>(`${KEY_SELECT} WHERE k.id = $1`, [rows[0].id]);
  return { apiKey: created[0], key };
}

/** Null when there is no such key, or it was revoked before. */
export async function revokeApiKey(id: string, actorId: string): Promise<string | null> {
  const { rows } = await getPgPool().query<{ name: string }>('UPDATE api_keys SET revoked_at = NOW(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING name', [id, actorId]);
  return rows[0]?.name ?? null;
}

/** What a request with a valid key may do. */
export interface ApiKeyIdentity {
  id: string;
  permissions: ApiPermission[];
  requestsPerMinute: number;
  scope: UserScope;
}

export async function identifyApiKey(key: string): Promise<ApiKeyIdentity | null> {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const { rows } = await getPgPool().query<Omit<ApiKeyIdentity, 'scope'> & { regionIds: string[] }>(
    `SELECT id::text, permissions, requests_per_minute AS "requestsPerMinute", region_ids::text[] AS "regionIds"
       FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
    [hashSecret(key)],
  );
  if (!rows[0]) return null;
  const { regionIds, ...identity } = rows[0];
  // To the minute is enough to see that a key is in use.
  getPgPool()
    .query("UPDATE api_keys SET last_used_at = NOW() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 minute')", [identity.id])
    .catch((err: unknown) => logger.warn({ err }, '[api-key] Use could not be recorded'));
  return { ...identity, scope: await scopeOfRegions(regionIds) };
}

/** Another system stops working when its key ends, so administrators hear of it in time. Once for each key. */
export async function warnAboutExpiringKeys(): Promise<void> {
  const { rows } = await getPgPool().query<{ id: string; name: string; day: string }>(
    `SELECT id::text, name, to_char(expires_at AT TIME ZONE 'Asia/Jakarta', 'DD-MM-YYYY') AS day FROM api_keys
      WHERE revoked_at IS NULL AND expires_at BETWEEN NOW() AND NOW() + make_interval(days => $1)`,
    [EXPIRY_NOTICE_DAYS],
  );
  for (const { id, name, day } of rows) {
    await notify(getPgPool(), { roles: ['admin'] }, {
      kind: 'integration', title: `Kunci API ${name} berakhir pada ${day}`, body: 'Buat kunci baru, pasang di sistem yang memakainya, lalu cabut yang lama.',
      link: '/admin/integrations', linkLabel: 'Buka Integrasi', dedupeKey: `api-key:${id}:expiring`,
    });
  }
}
