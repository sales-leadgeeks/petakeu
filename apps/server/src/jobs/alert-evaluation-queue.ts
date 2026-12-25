import { Worker, type Job, type Queue } from 'bullmq';

import { evaluateAlerts } from '../services/alert-service';
import { logger } from '../utils/logger';

import { QUEUES, getQueue, redisConnection, soon } from './queues';

const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface AlertEvaluationJobData {
  /** YYYY-MM */
  period: string;
}

/**
 * One job id per period so the cron and confirm triggers collapse into one run
 * while a job is waiting. BullMQ rejects custom ids containing ':'
 * ("Custom Id cannot contain :"), hence the dash separator.
 */
export function alertEvaluationJobId(period: string): string {
  return `alert-eval-${period}`;
}

/**
 * Follow-up id used while the base job is `active`: BullMQ's add() is a no-op for an
 * existing id, and a running evaluation may have read data from before the confirm
 * that triggered this enqueue, so that trigger would otherwise be lost.
 */
export function alertEvaluationRerunJobId(period: string): string {
  return `${alertEvaluationJobId(period)}-rerun`;
}

/** True when the period's base job is running right now. A failed lookup counts as "not active". */
async function isBaseJobActive(jobQueue: Queue, period: string): Promise<boolean> {
  try {
    const existing = await soon(jobQueue.getJob(alertEvaluationJobId(period)));
    return existing !== undefined && existing !== null && (await soon(existing.getState())) === 'active';
  } catch (err) {
    logger.warn({ err, period }, '[alert-evaluation] Could not inspect the existing job; enqueuing the base id');
    return false;
  }
}

/**
 * Enqueue an evaluation for `period` (YYYY-MM). Throws if Redis is unavailable; callers must catch.
 *
 * Normally the base id collapses repeated triggers while a job is waiting. If the base job is
 * already `active` the add would be dropped, so a single follow-up (`...-rerun`) is queued instead;
 * it collapses the same way while it waits and runs after the active job (concurrency 1).
 */
export async function enqueueAlertEvaluation(period: string): Promise<void> {
  if (!PERIOD_PATTERN.test(period)) {
    throw new Error(`Invalid alert evaluation period: ${period}`);
  }
  const jobQueue = getQueue('alerts');
  const jobId = (await isBaseJobActive(jobQueue, period))
    ? alertEvaluationRerunJobId(period)
    : alertEvaluationJobId(period);
  await soon(jobQueue.add('evaluate', { period }, { jobId, attempts: 1, removeOnComplete: true, removeOnFail: true }));
}

export async function processAlertEvaluation(job: Job<AlertEvaluationJobData>): Promise<void> {
  const { period } = job.data;
  try {
    logger.info({ period, ...(await evaluateAlerts(period)) }, '[alert-evaluation] Run finished');
  } catch (err) {
    // The next refresh, at most 15 minutes away, starts another run.
    logger.error({ err, period }, '[alert-evaluation] Run failed');
  }
}

export function startAlertEvaluationWorker(): Worker<AlertEvaluationJobData> {
  const worker = new Worker<AlertEvaluationJobData>(QUEUES.alerts, processAlertEvaluation, { connection: redisConnection(), concurrency: 1 });
  worker.on('error', (err) => logger.error({ err }, '[alert-evaluation] Worker error'));
  logger.info('[alert-evaluation] Worker started');
  return worker;
}
