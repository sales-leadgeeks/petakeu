import { getPgPool } from '../db/postgres';
import { getRedisClient } from '../db/redis';
import { logger } from '../utils/logger';

import { DEMO_ACTOR } from './demo-data';

/** Redis key stamped only after `refresh_mv_payments_with_cut()` resolved without throwing. */
export const MV_REFRESHED_AT_KEY = 'petakeu:meta:mv_refreshed_at';

// A Redis outage must never block an upload confirm, the cron, or this endpoint
// (node-redis queues commands while disconnected), so every call is bounded.
const REDIS_TIMEOUT_MS = 1000;

export interface DataFreshness {
  /** Newer of the last confirmed upload and the last payment write, ISO 8601. */
  dataAsOf: string | null;
  /** Last successful materialized-view refresh, ISO 8601 (best effort). */
  mvRefreshedAt: string | null;
  /** Upload id of the last confirm, only when that confirm is the newest data change. */
  lastUploadId: string | null;
  /** The figures are invented, by `cli/demo-data.ts`. */
  demo?: true;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Redis operation timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Stamp a successful MV refresh. Never throws. */
export async function recordMvRefresh(at: Date = new Date()): Promise<void> {
  try {
    await withTimeout(getRedisClient().set(MV_REFRESHED_AT_KEY, at.toISOString()), REDIS_TIMEOUT_MS);
  } catch (error) {
    logger.warn({ err: error }, '[freshness] Failed to record MV refresh timestamp');
  }
}

async function readMvRefreshedAt(): Promise<string | null> {
  try {
    const raw = await withTimeout(getRedisClient().get(MV_REFRESHED_AT_KEY), REDIS_TIMEOUT_MS);
    return toDate(raw)?.toISOString() ?? null;
  } catch (error) {
    logger.warn({ err: error }, '[freshness] Failed to read MV refresh timestamp');
    return null;
  }
}

/** For visitors: when what they can see last changed. Nothing about work that is not published yet. */
async function getPublicFreshness(): Promise<DataFreshness> {
  const { rows } = await getPgPool().query<{ latest: Date | string | null }>(
    `SELECT MAX(COALESCE(w.published_at, p.updated_at)) AS latest
       FROM payments p LEFT JOIN approval_workflows w ON w.upload_id = p.upload_id
      WHERE w.id IS NULL OR w.status = 'published'`,
  );
  return { dataAsOf: toDate(rows[0]?.latest)?.toISOString() ?? null, mvRefreshedAt: await readMvRefreshedAt(), lastUploadId: null };
}

/** For someone with regions of their own: when those last changed. */
async function getScopedFreshness(regionIds: readonly string[]): Promise<DataFreshness> {
  const { rows } = await getPgPool().query<{ latest: Date | string | null }>('SELECT MAX(updated_at) AS latest FROM payments WHERE region_id = ANY($1::uuid[])', [regionIds]);
  return { dataAsOf: toDate(rows[0]?.latest)?.toISOString() ?? null, mvRefreshedAt: await readMvRefreshedAt(), lastUploadId: null };
}

/** One upload is enough: figures that are added to invented ones are of no use as real ones either. */
export async function hasDemoData(): Promise<boolean> {
  return ((await getPgPool().query('SELECT 1 FROM uploads WHERE created_by = $1 LIMIT 1', [DEMO_ACTOR])).rowCount ?? 0) > 0;
}

export async function getFreshness(options: { publishedOnly?: boolean; scope?: readonly string[] } = {}): Promise<DataFreshness> {
  const [freshness, demo] = await Promise.all([readFreshness(options), hasDemoData()]);
  return demo ? { ...freshness, demo } : freshness;
}

async function readFreshness(options: { publishedOnly?: boolean; scope?: readonly string[] }): Promise<DataFreshness> {
  if (options.publishedOnly) return getPublicFreshness();
  if (options.scope) return getScopedFreshness(options.scope);
  const pool = getPgPool();
  const [confirmResult, paymentResult, mvRefreshedAt] = await Promise.all([
    pool.query<{ id: string; confirmed_at: Date | string | null }>(
      `SELECT id::text AS id, confirmed_at
         FROM uploads
        WHERE status = 'persisted'
        ORDER BY confirmed_at DESC NULLS LAST
        LIMIT 1`
    ),
    pool.query<{ latest: Date | string | null }>('SELECT MAX(updated_at) AS latest FROM payments'),
    readMvRefreshedAt(),
  ]);

  const confirmRow = confirmResult.rows[0];
  const latestConfirm = toDate(confirmRow?.confirmed_at);
  const latestPaymentWrite = toDate(paymentResult.rows[0]?.latest);

  // confirmUpload writes payments and confirmed_at in one transaction (same NOW()),
  // so a tie counts as the confirm being the newest change.
  const confirmIsNewest =
    latestConfirm !== null && (latestPaymentWrite === null || latestConfirm.getTime() >= latestPaymentWrite.getTime());
  const dataAsOf = confirmIsNewest ? latestConfirm : latestPaymentWrite;

  return {
    dataAsOf: dataAsOf?.toISOString() ?? null,
    mvRefreshedAt,
    lastUploadId: confirmIsNewest && confirmRow ? confirmRow.id : null,
  };
}

export const freshnessService = {
  getFreshness,
  recordMvRefresh,
};
