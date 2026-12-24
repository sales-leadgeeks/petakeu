import { schedule } from 'node-cron';

import { getPgPool } from '../db/postgres';
import { refreshRevenue } from '../services/revenue-read-model';
import { logger } from '../utils/logger';
import { dbQueryDuration } from '../utils/metrics';
import { currentPeriod } from '../utils/period';

import { enqueueAlertEvaluation } from './alert-evaluation-queue';

/**
 * Latest MV period, capped at the current month: future periods are accepted by
 * upload validation, and alerts must not be evaluated for a month that has not happened.
 */
export async function latestAlertPeriod(now: Date = new Date()): Promise<string | null> {
  const { rows } = await getPgPool().query(
    `SELECT to_char(LEAST(MAX(period), date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta')::date), 'YYYY-MM') AS period
       FROM mv_payments_with_cut`,
  );
  const period = rows[0]?.period;
  if (typeof period !== 'string' || period === '') return null;
  // Defensive second cap in case the DB clock/timezone is ahead of ours.
  const current = currentPeriod(now);
  return period > current ? current : period;
}

/** Enqueue the alert evaluation for the latest period; never throws (Redis down must not fail the cron). */
export async function enqueueLatestAlertEvaluation(now: Date = new Date()): Promise<void> {
  try {
    const period = await latestAlertPeriod(now);
    if (period) await enqueueAlertEvaluation(period);
  } catch (err) {
    logger.warn({ err }, '[cron] Failed to enqueue alert evaluation');
  }
}

/** One cron tick: refresh the figures and their caches, then enqueue alerts. */
export async function runMvRefreshTick(): Promise<void> {
  const startTime = Date.now();
  const refreshed = await refreshRevenue();
  dbQueryDuration.observe({ query_type: 'refresh', table: 'mv_payments_with_cut' }, (Date.now() - startTime) / 1000);
  // Alerts only on figures known to be current.
  if (refreshed) await enqueueLatestAlertEvaluation();
}

export function startMvRefreshCron(): void {
  // Refresh materialized view every 15 minutes
  schedule('*/15 * * * *', runMvRefreshTick);
  logger.info('[cron] Materialized view refresh scheduled (every 15 min)');
}
