import { createHmac, randomBytes } from 'node:crypto';

import { webhookPrivateHosts } from '../config/webhooks';
import { getPgPool } from '../db/postgres';
import { AppError } from '../utils/app-error';
import { logger } from '../utils/logger';
import { PrivateAddressError, isPublicAddress, postJson } from '../utils/outgoing-request';
import { startPolling } from '../utils/polling';
import { reseal, seal, unseal } from '../utils/secret-box';

import { reportSystemFailure } from './notification-service';

import type { Queryable } from '../types/database';
import type { Webhook, WebhookEvent } from '../types/webhook';

/**
 * Calls to other systems, signed as https://www.standardwebhooks.com describes,
 * so that ready-made libraries can check them. A call may arrive twice: its
 * `webhook-id` stays the same.
 */

const SEAL_PURPOSE = 'webhook';
const SECRET_PREFIX = 'whsec_';
const TIMEOUT_MS = 10_000;
const POLL_MS = 5_000;
/** Minutes before the second attempt, the third, and so on: a day in all. */
const RETRY_MINUTES = [1, 5, 30, 120, 360, 900];
const RECENT = 5;

/** The address as it will be called, or a 400 that says what is wrong with it. */
export function webhookUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError('Alamat webhook tidak valid. Contoh: https://contoh.go.id/petakeu', 400);
  }
  if (url.username || url.password) throw new AppError('Alamat webhook tidak boleh memuat nama pengguna atau kata sandi', 400);
  if (webhookPrivateHosts().has(url.hostname)) {
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  }
  if (url.protocol !== 'https:') throw new AppError('Alamat webhook harus memakai https://', 400);
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (literal === 'localhost' || (/^[\d.]+$|:/.test(literal) && !isPublicAddress(literal))) {
    throw new AppError('Alamat webhook berada di jaringan internal. Pengelola server dapat mengizinkannya lewat WEBHOOK_PRIVATE_HOSTS', 400);
  }
  return url.href;
}

export async function listWebhooks(id?: string): Promise<Webhook[]> {
  const { rows } = await getPgPool().query<Webhook>(
    `SELECT w.id::text, w.name, w.url, user_display_name(w.created_by) AS "createdBy", w.created_at AS "createdAt",
            COALESCE((SELECT json_agg(json_build_object('id', d.id, 'type', d.type, 'status', d.status, 'attempts', d.attempts, 'result', d.last_result, 'createdAt', d.created_at) ORDER BY d.created_at DESC, d.id)
                        FROM (SELECT * FROM webhook_deliveries x WHERE x.webhook_id = w.id ORDER BY x.created_at DESC, x.id LIMIT ${RECENT}) d), '[]') AS deliveries
       FROM webhooks w WHERE $1::uuid IS NULL OR w.id = $1 ORDER BY lower(w.name), w.id`,
    [id ?? null],
  );
  return rows;
}

/** `secret` is in this answer only. */
export async function createWebhook(input: { name: string; url: string }, actorId: string): Promise<{ webhook: Webhook; secret: string }> {
  const secret = `${SECRET_PREFIX}${randomBytes(32).toString('base64')}`;
  const { rows } = await getPgPool().query<{ id: string }>(
    'INSERT INTO webhooks(name, url, secret, created_by) VALUES ($1, $2, $3, $4) RETURNING id::text', [input.name, webhookUrl(input.url), seal(SEAL_PURPOSE, secret), actorId],
  );
  return { webhook: (await listWebhooks(rows[0].id))[0], secret };
}

/** Its name; null when there is no such webhook. */
export async function deleteWebhook(id: string): Promise<string | null> {
  const { rows } = await getPgPool().query<{ name: string }>('DELETE FROM webhooks WHERE id = $1 RETURNING name', [id]);
  return rows[0]?.name ?? null;
}

async function queue(db: Queryable, event: WebhookEvent, options: { webhookId?: string; delayMinutes: number }): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO webhook_deliveries(webhook_id, type, payload, next_attempt_at)
     SELECT id, $1, $2::jsonb, NOW() + make_interval(mins => $3) FROM webhooks WHERE $4::uuid IS NULL OR id = $4 RETURNING id::text`,
    [event.type, JSON.stringify({ type: event.type, timestamp: new Date().toISOString(), data: event.data }), options.delayMinutes, options.webhookId ?? null],
  );
  return rows.map((row) => row.id);
}

/** False when there is no such webhook. */
export const pingWebhook = async (id: string): Promise<boolean> => (await queue(getPgPool(), { type: 'ping', data: {} }, { webhookId: id, delayMinutes: 0 })).length > 0;

/** What the public can read about the places in an upload: a fingerprint for each region and month. */
async function publicFigures(db: Queryable, uploadId: string): Promise<Map<string, string>> {
  const { rows } = await db.query<{ place: string; figures: string }>(
    `WITH places AS (
       SELECT region_id, period FROM staged_upload_rows WHERE upload_id = $1 AND NOT excluded AND region_id IS NOT NULL AND period IS NOT NULL
       UNION SELECT region_id, period FROM payments WHERE upload_id = $1)
     SELECT to_char(places.period, 'YYYY-MM') || ' ' || r.code_bps AS place,
            COALESCE((SELECT string_agg(concat_ws(':', p.revenue_type, p.public_gross_amount, p.public_share_amount, p.public_net_amount), ',' ORDER BY p.revenue_type, p.public_gross_amount)
                        FROM payment_facts p WHERE p.region_id = places.region_id AND p.period = places.period AND p.public_gross_amount IS NOT NULL), '') || '|' ||
            COALESCE((SELECT string_agg(concat_ws(':', t.revenue_type, t.public_target), ',' ORDER BY t.revenue_type)
                        FROM target_facts t WHERE t.region_id = places.region_id AND t.period = places.period AND t.public_target IS NOT NULL), '') AS figures
       FROM places JOIN regions r ON r.id = places.region_id`,
    [uploadId],
  );
  return new Map(rows.map((row) => [row.place, row.figures]));
}

/**
 * Runs `publish` and writes a call for each webhook about what that changed for
 * the public, in the same transaction. Whoever is told reads the figures at once,
 * so the calls wait for `releaseDeliveries`; if that never comes, until the next
 * scheduled refresh of the figures has surely passed.
 */
export async function announcingChanges<T>(client: Queryable, uploadId: string, publish: () => Promise<T>): Promise<{ result: T; deliveries: string[] }> {
  const { rowCount } = await client.query('SELECT 1 FROM webhooks LIMIT 1');
  const before = rowCount ? await publicFigures(client, uploadId) : null;
  const result = await publish();
  if (!before) return { result, deliveries: [] };
  const changed = [...(await publicFigures(client, uploadId))].filter(([place, figures]) => before.get(place) !== figures).map(([place]) => place.split(' '));
  if (changed.length === 0) return { result, deliveries: [] };
  const [periods, regionCodes] = [0, 1].map((part) => [...new Set(changed.map((place) => place[part]))].sort());
  return { result, deliveries: await queue(client, { type: 'period.published', data: { periods, regionCodes } }, { delayMinutes: 20 }) };
}

/** The publication is done by now, so this may fail: the calls are then only later. */
export async function releaseDeliveries(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    await getPgPool().query("UPDATE webhook_deliveries SET next_attempt_at = NOW() WHERE id = ANY($1::uuid[]) AND status = 'waiting' AND attempts = 0", [ids]);
  } catch (err) {
    logger.warn({ err }, '[webhook] Calls could not be released; they go out by themselves later');
  }
}

export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}

interface ClaimedDelivery {
  id: string;
  type: WebhookEvent['type'];
  payload: unknown;
  attempts: number;
  url: string;
  secret: string;
}

/** Null when the other side took it. */
async function call(delivery: ClaimedDelivery): Promise<string | null> {
  const secret = unseal(SEAL_PURPOSE, delivery.secret);
  if (secret === null) return 'Rahasia tidak dapat dibaca karena AUTH_SECRET berubah. Hapus webhook ini lalu buat lagi';
  const url = new URL(delivery.url);
  const body = JSON.stringify(delivery.payload);
  const timestamp = Math.floor(Date.now() / 1000);
  try {
    const status = await postJson(url, {
      'User-Agent': 'Petakeu-Webhook/1', 'webhook-id': delivery.id, 'webhook-timestamp': String(timestamp), 'webhook-signature': signWebhook(secret, delivery.id, timestamp, body),
    }, body, { allowPrivate: webhookPrivateHosts().has(url.hostname), timeoutMs: TIMEOUT_MS });
    return status >= 200 && status < 300 ? null : `HTTP ${status}`;
  } catch (error) {
    if (error instanceof PrivateAddressError) return 'Alamat berada di jaringan internal';
    const { name, code } = error as { name?: string; code?: string };
    return name === 'AbortError' || name === 'TimeoutError' ? `Tidak menjawab dalam ${TIMEOUT_MS / 1000} detik` : code ?? 'Gagal terhubung';
  }
}

async function deliver(delivery: ClaimedDelivery): Promise<void> {
  const failure = await call(delivery);
  const retryIn = delivery.type === 'ping' ? undefined : RETRY_MINUTES[delivery.attempts - 1];
  const status = failure === null ? 'delivered' : retryIn === undefined ? 'failed' : 'waiting';
  if (failure !== null) logger.warn({ deliveryId: delivery.id, attempts: delivery.attempts, status, failure }, '[webhook] Not delivered');
  const { rowCount } = await getPgPool().query(
    `UPDATE webhook_deliveries SET status = $2, last_result = $3, delivered_at = CASE WHEN $2 = 'delivered' THEN NOW() END, next_attempt_at = NOW() + make_interval(mins => $4) WHERE id = $1`,
    [delivery.id, status, failure ?? 'Diterima', retryIn ?? 0],
  );
  // A test is looked at by whoever asked for it. Without a row, someone has deleted the webhook meanwhile.
  if (rowCount && status === 'failed' && delivery.type !== 'ping') await reportSystemFailure(getPgPool());
}

/** Sends what is due. Safe to run in several processes at once. */
export async function sendDueWebhooks(stopped: () => boolean = () => false): Promise<number> {
  // Claimed by a process that is gone. The other side knows the id, so it may arrive again.
  await getPgPool().query("UPDATE webhook_deliveries SET status = 'waiting' WHERE status = 'sending' AND claimed_at < NOW() - INTERVAL '5 minutes'");
  let sent = 0;
  while (!stopped()) {
    const { rows } = await getPgPool().query<ClaimedDelivery>(
      `UPDATE webhook_deliveries d SET status = 'sending', claimed_at = NOW(), attempts = d.attempts + 1 FROM webhooks w
        WHERE w.id = d.webhook_id AND d.id = ANY(ARRAY(SELECT id FROM webhook_deliveries WHERE status = 'waiting' AND next_attempt_at <= NOW() ORDER BY next_attempt_at LIMIT 5 FOR UPDATE SKIP LOCKED))
        RETURNING d.id::text, d.type, d.payload, d.attempts, w.url, w.secret`,
    );
    if (rows.length === 0) break;
    const results = await Promise.allSettled(rows.map(deliver));
    for (const result of results) if (result.status === 'rejected') logger.error({ err: result.reason as unknown }, '[webhook] Outcome could not be recorded');
    sent += rows.length;
  }
  return sent;
}

export const startWebhookSender = () => startPolling('webhooks', POLL_MS, sendDueWebhooks);

export async function purgeOldDeliveries(): Promise<void> {
  await getPgPool().query("DELETE FROM webhook_deliveries WHERE status IN ('delivered', 'failed', 'dismissed') AND created_at < NOW() - INTERVAL '90 days'");
}

/** After a rotation of AUTH_SECRET, like `resealTwoFactorSecrets`. */
export async function resealWebhookSecrets(): Promise<number> {
  const { rows } = await getPgPool().query<{ id: string; secret: string }>('SELECT id::text, secret FROM webhooks');
  let moved = 0;
  for (const { id, secret } of rows) {
    const resealed = reseal(SEAL_PURPOSE, secret);
    if (resealed) moved += (await getPgPool().query('UPDATE webhooks SET secret = $3 WHERE id = $1 AND secret = $2', [id, secret, resealed])).rowCount ?? 0;
  }
  return moved;
}
