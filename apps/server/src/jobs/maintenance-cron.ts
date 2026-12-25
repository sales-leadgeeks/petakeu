import { schedule } from 'node-cron';

import { purgeAuditLogs } from '../services/audit-retention-service';
import { purgeExpiredCredentials } from '../services/session-service';
import { logger } from '../utils/logger';

export async function runMaintenance(): Promise<void> {
  // One failing task must not keep the others from running.
  for (const task of [purgeExpiredCredentials, purgeAuditLogs]) {
    try {
      await task();
    } catch (err) {
      logger.error({ err, task: task.name }, '[cron] Maintenance failed');
    }
  }
}

/** Nightly housekeeping. */
export function startMaintenanceCron(): void {
  schedule('17 1 * * *', runMaintenance, { timezone: 'Asia/Jakarta' });
}
