import { schedule } from 'node-cron';

import { purgeExpiredCredentials } from '../services/session-service';
import { logger } from '../utils/logger';

export async function runMaintenance(): Promise<void> {
  try {
    await purgeExpiredCredentials();
  } catch (err) {
    logger.error({ err }, '[cron] Maintenance failed');
  }
}

/** Nightly housekeeping. */
export function startMaintenanceCron(): void {
  schedule('17 1 * * *', runMaintenance, { timezone: 'Asia/Jakarta' });
}
