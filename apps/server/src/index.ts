import 'dotenv/config';
import { createApp } from './server';
import { shutdownPg } from './db/postgres';
import { invalidateCaches, shutdownRedis } from './db/redis';
import { runMigrations } from './db/migrate';
import { initStorage } from './services/storage-service';
import { loadRegionReference } from './services/region-reference-service';
import { resealTwoFactorSecrets } from './services/two-factor-service';
import { startUploadWorker } from './jobs/upload-worker';
import { startReportWorker } from './jobs/report-worker';
import { startAlertEvaluationWorker } from './jobs/alert-evaluation-queue';
import { closeQueues } from './jobs/queues';
import { startRecurringTasks } from './jobs/recurring';
import { startMailSender } from './services/mail-outbox';
import { resealWebhookSecrets, startWebhookSender } from './services/webhook-service';
import { mailUndelivered } from './services/report-delivery-service';
import { assertAuthConfig, assertProductionConfig, loadEnv } from './config/env';
import { startTracing, shutdownTracing } from './utils/tracing';
import { logger } from './utils/logger';

const env = loadEnv();
assertAuthConfig(env);
assertProductionConfig(env);

async function main() {
  // Start OpenTelemetry tracing
  if (env.nodeEnv !== 'test' && process.env.OTEL_SDK_DISABLED !== 'true') {
    startTracing();
  }

  logger.info('[petakeu] Starting server...');

  // 1. Run DB migrations
  try {
    await runMigrations();
    logger.info('[petakeu] Migrations completed');
    await loadRegionReference();
    if (env.authSecretPrevious) {
      const resealed = { twoFactor: await resealTwoFactorSecrets(), webhooks: await resealWebhookSecrets() };
      if (resealed.twoFactor + resealed.webhooks > 0) logger.info(resealed, 'Stored secrets moved to the new AUTH_SECRET');
    }
    // The previous version may have cached answers in another shape.
    await invalidateCaches();
  } catch (err) {
    logger.error({ err }, '[petakeu] Migration failed, exiting');
    process.exit(1);
  }

  // 2. Init object storage (create buckets if needed)
  try {
    await initStorage();
    logger.info('[petakeu] Storage initialized');
  } catch (err) {
    logger.warn({ err }, '[petakeu] Storage init failed (non-fatal)');
  }

  // 3. Start background workers
  const uploadWorker = startUploadWorker();
  const reportWorker = startReportWorker();
  const alertEvaluationWorker = startAlertEvaluationWorker();
  const mailSender = startMailSender(mailUndelivered);
  const webhookSender = startWebhookSender();
  const recurringTasks = startRecurringTasks();

  // 4. Start HTTP server
  const app = await createApp();
  const server = app.listen(env.port, (error?: Error) => {
    if (error) {
      // Express 5 reports bind failures here. Without a port this process
      // would keep consuming jobs unseen.
      logger.fatal({ err: error }, `[petakeu] Cannot listen on port ${env.port}, exiting`);
      process.exit(1);
    }
    logger.info(`[petakeu] Server running on port ${env.port}`);
  });

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info(`[petakeu] Received ${signal}, shutting down gracefully...`);
    // Nothing new starts; what is running may finish. Requests are still answered
    // meanwhile, because the browser that draws a report asks for its figures here.
    await recurringTasks.close();
    await Promise.all([uploadWorker, reportWorker, alertEvaluationWorker, mailSender, webhookSender].map((worker) => worker.close()));
    server.close(async () => {
      await closeQueues();
      await shutdownPg();
      await shutdownRedis();
      await shutdownTracing();
      logger.info('[petakeu] Shutdown complete');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, '[petakeu] Fatal error');
  process.exit(1);
});
