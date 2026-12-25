import { closeQueues } from './jobs/queues';
import { startAlertEvaluationWorker } from './jobs/alert-evaluation-queue';
import { startRecurringTasks } from './jobs/recurring';
import { startReportWorker } from './jobs/report-worker';
import { startUploadWorker } from './jobs/upload-worker';
import { pendingMigrations, runMigrations } from './db/migrate';
import { shutdownPg } from './db/postgres';
import { ensureApplicationRole } from './db/application-role';
import { shutdownRedis } from './db/redis';
import { createApp, createHealthApp } from './server';
import { startMailSender } from './services/mail-outbox';
import { loadRegionReference } from './services/region-reference-service';
import { mailUndelivered } from './services/report-delivery-service';
import { refreshRevenue } from './services/revenue-read-model';
import { initStorage } from './services/storage-service';
import { resealTwoFactorSecrets } from './services/two-factor-service';
import { resealWebhookSecrets, startWebhookSender } from './services/webhook-service';
import { logger } from './utils/logger';
import { shutdownTracing } from './utils/start-tracing';

import type { Express } from 'express';
import type { Server } from 'node:http';
import type { EnvConfig } from './config/env';

/**
 * One image, four ways to run it. `migrate` prepares database and storage, and
 * ends. `api` answers requests, `worker` does everything else; there can be
 * several of each. `all` does it all in one process, for development.
 */
export const PROCESS_ROLES = ['all', 'api', 'worker', 'migrate'] as const;
export type ProcessRole = (typeof PROCESS_ROLES)[number];
export const isProcessRole = (value: string): value is ProcessRole => (PROCESS_ROLES as readonly string[]).includes(value);

/** Everything that must be there before anyone uses this version. Safe to run again, and by several at once. */
async function prepare(env: EnvConfig): Promise<void> {
  await runMigrations();
  await loadRegionReference();
  await ensureApplicationRole();
  if (env.authSecretPrevious) {
    const resealed = { twoFactor: await resealTwoFactorSecrets(), webhooks: await resealWebhookSecrets() };
    logger.info(resealed, 'Stored secrets moved to the new AUTH_SECRET');
  }
  // The previous version may have cached answers in another shape, or changed what it does not add up itself.
  await refreshRevenue();
  await initStorage();
  logger.info('[petakeu] Database and storage are ready');
}

/** An api or worker that is newer than the database would fail later, in the middle of something. */
async function assertPrepared(): Promise<void> {
  const pending = await pendingMigrations();
  if (pending.length > 0) throw new Error(`The database misses ${pending.length} migration(s), from ${pending[0]}. Run the role "migrate" first`);
}

async function listen(app: Express, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    // Express 5 reports bind failures here. Without a port this process would go on taking jobs unseen.
    const server = app.listen(port, (error?: Error) => (error ? reject(error) : resolve(server)));
  });
}

/** Compose waits `stop_grace_period` before it kills; this must be less, so that the reason is in the log. */
function shutdownSeconds(): number {
  const seconds = Number(process.env.SHUTDOWN_TIMEOUT_SECONDS || 80);
  if (!Number.isFinite(seconds) || seconds < 1) throw new Error('SHUTDOWN_TIMEOUT_SECONDS must be a number of seconds, at least 1');
  return seconds;
}

async function closeConnections(): Promise<void> {
  await closeQueues();
  await shutdownPg();
  await shutdownRedis();
  await shutdownTracing();
}

export async function startProcess(role: ProcessRole, env: EnvConfig): Promise<void> {
  const patience = shutdownSeconds();
  if (role === 'migrate') {
    await prepare(env);
    await closeConnections();
    return;
  }
  if (role === 'all') await prepare(env);
  else await assertPrepared();

  const background = role === 'api' ? [] : [
    startUploadWorker(), startReportWorker(), startAlertEvaluationWorker(), startMailSender(mailUndelivered), startWebhookSender(), startRecurringTasks(),
  ];
  const server = await listen(role === 'worker' ? createHealthApp() : await createApp(), env.port);
  logger.info({ role, port: env.port }, '[petakeu] Running');

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal, role }, '[petakeu] Stopping');
    setTimeout(() => {
      // Jobs that are cut off are found and done again by another worker.
      logger.error({ role, seconds: patience }, '[petakeu] Work did not end in time; leaving it');
      logger.flush(() => process.exit(1));
    }, patience * 1000).unref();
    // Nothing new starts; what is running may finish. Requests are still answered
    // meanwhile, because the browser that draws a report asks for its figures here.
    await Promise.all(background.map((part) => part.close()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeConnections();
    logger.info({ role }, '[petakeu] Stopped');
    logger.flush(() => process.exit(0));
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      stop(signal).catch((err: unknown) => {
        logger.error({ err }, '[petakeu] Could not stop cleanly');
        logger.flush(() => process.exit(1));
      });
    });
  }
}
