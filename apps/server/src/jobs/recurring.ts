import { schedule, type ScheduledTask } from 'node-cron';

import { sendAlertDigest } from '../services/alert-service';
import { warnAboutExpiringKeys } from '../services/api-key-service';
import { purgeAuditLogs } from '../services/audit-retention-service';
import { warnAboutMissingBackup } from '../services/backup-service';
import { purgeOldMessages } from '../services/notification-service';
import { purgeExpiredReportFiles } from '../services/report-file-service';
import { runDueSchedules } from '../services/report-schedule-service';
import { requeueLostReports } from '../services/report-service';
import { purgeExpiredCredentials } from '../services/session-service';
import { purgeAbandonedFiles, requeueLostUploads } from '../services/upload-service';
import { purgeOldDeliveries } from '../services/webhook-service';
import { logger } from '../utils/logger';

import { runMvRefreshTick } from './mv-refresh-cron';

/**
 * Everything that runs by the clock. Each task may run in several processes at
 * once: they lock their rows, or do nothing the second time.
 */
const TASKS: ReadonlyArray<readonly [name: string, cron: string, run: () => Promise<unknown>]> = [
  ['refresh figures', '*/15 * * * *', runMvRefreshTick],
  ['scheduled reports', '* * * * *', () => runDueSchedules()],
  ['lost uploads', '*/5 * * * *', requeueLostUploads],
  ['lost reports', '*/5 * * * *', requeueLostReports],
  ['alert summary', '0 7 * * *', sendAlertDigest],
  ['expiring API keys', '10 7 * * *', warnAboutExpiringKeys],
  ['missing backup', '20 7 * * *', warnAboutMissingBackup],
  ['expired credentials', '17 1 * * *', purgeExpiredCredentials],
  ['expired reports', '27 1 * * *', purgeExpiredReportFiles],
  ['abandoned files', '32 1 * * *', purgeAbandonedFiles],
  ['old messages', '37 1 * * *', purgeOldMessages],
  ['old webhook calls', '42 1 * * *', purgeOldDeliveries],
  ['old audit entries', '47 1 * * *', purgeAuditLogs],
];

export function startRecurringTasks(): { close(): Promise<void> } {
  const running = new Set<Promise<void>>();
  const tasks = TASKS.map(([name, cron, run]): ScheduledTask =>
    schedule(cron, () => {
      const turn = run().then(() => undefined, (err: unknown) => logger.error({ err, task: name }, '[recurring] Task failed'));
      running.add(turn);
      void turn.finally(() => running.delete(turn));
      return turn;
    }, { timezone: 'Asia/Jakarta', noOverlap: true, name }));
  logger.info({ tasks: TASKS.length }, '[recurring] Started');
  return {
    close: async () => {
      await Promise.all(tasks.map((task) => task.destroy()));
      await Promise.all(running);
    },
  };
}
