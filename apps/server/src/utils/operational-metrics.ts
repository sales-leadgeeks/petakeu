import { Gauge } from '@prometheus-io/client';

import { getPgPool } from '../db/postgres';
import { QUEUES, getQueue, soon, type QueueKey } from '../jobs/queues';

import { checkCache, checkDatabase, checkRedis, checkStorage } from './health';
import { logger } from './logger';
import { register } from './metrics';

/** Read when Prometheus asks. What cannot be read is left out, and shows as a dependency that is down. */
function gauge(name: string, help: string, labelNames: string[], read: (set: (labels: Record<string, string>, value: number) => void) => Promise<void>): Gauge {
  return new Gauge({
    name, help, labelNames, registers: [register],
    async collect() {
      this.reset();
      try {
        await soon(read((labels, value) => this.set(labels, value)));
      } catch (err) {
        logger.debug({ err, metric: name }, '[metrics] Not available');
      }
    },
  });
}

const queueKeys = Object.keys(QUEUES) as QueueKey[];

export const operationalMetrics = [
  gauge('petakeu_dependency_up', '1 when the database, the Redis of the queues, the one of the cache, or the file storage answers', ['dependency'], async (set) => {
    const checks = { database: checkDatabase, redis: checkRedis, cache: checkCache, storage: checkStorage };
    // First, so that one that hangs shows as down.
    for (const dependency of Object.keys(checks)) set({ dependency }, 0);
    await Promise.all(Object.entries(checks).map(async ([dependency, check]) => set({ dependency }, (await check()).status === 'healthy' ? 1 : 0)));
  }),
  gauge('petakeu_queue_jobs', 'Jobs in each queue by state', ['queue', 'state'], async (set) => {
    for (const queue of queueKeys) {
      const counts = await getQueue(queue).getJobCounts('waiting', 'active', 'delayed', 'failed');
      for (const [state, count] of Object.entries(counts)) set({ queue, state }, count);
    }
  }),
  gauge('petakeu_queue_workers', 'Workers that take jobs out of each queue', ['queue'], async (set) => {
    for (const queue of queueKeys) set({ queue }, await getQueue(queue).getWorkersCount());
  }),
  gauge('petakeu_queue_oldest_waiting_seconds', 'How long the first job in each queue has been waiting', ['queue'], async (set) => {
    for (const queue of queueKeys) {
      const [first] = await getQueue(queue).getJobs(['waiting'], 0, 0, true);
      set({ queue }, first ? (Date.now() - first.timestamp) / 1000 : 0);
    }
  }),
  gauge('petakeu_failed_work', 'Work that waits for an administrator on the page with failed work', ['kind'], async (set) => {
    const { rows } = await getPgPool().query<Record<string, number>>(
      `SELECT (SELECT COUNT(*) FROM uploads WHERE status = 'failed' AND system_failure IS NOT NULL)::int AS upload,
              (SELECT COUNT(*) FROM report_jobs WHERE status = 'failed' AND system_failure IS NOT NULL)::int AS report,
              (SELECT COUNT(*) FROM outgoing_mails WHERE status IN ('failed', 'unknown'))::int AS mail,
              (SELECT COUNT(*) FROM webhook_deliveries WHERE status = 'failed' AND type <> 'ping')::int AS webhook`,
    );
    for (const [kind, count] of Object.entries(rows[0])) set({ kind }, count);
  }),
  gauge('petakeu_in_use_since_timestamp_seconds', 'When the first account was made: from then on there is something to lose', [], async (set) => {
    const { rows } = await getPgPool().query<{ at: Date | null }>('SELECT MIN(created_at) AS at FROM users');
    if (rows[0].at) set({}, rows[0].at.getTime() / 1000);
  }),
  gauge('petakeu_backup_last_success_timestamp_seconds', 'When the last good backup was finished; absent until there is one', [], async (set) => {
    const { rows } = await getPgPool().query<{ at: Date | null }>('SELECT MAX(finished_at) AS at FROM backup_runs WHERE ok');
    if (rows[0].at) set({}, rows[0].at.getTime() / 1000);
  }),
];
