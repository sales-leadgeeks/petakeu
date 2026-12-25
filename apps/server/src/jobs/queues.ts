import { Queue, type DefaultJobOptions, type WorkerOptions } from 'bullmq';

/** Every BullMQ queue, with the same connection and the same rules for retries. */
export const QUEUES = {
  uploads: 'upload-processing',
  reports: 'report-generation',
  alerts: 'alert-evaluation',
} as const;
export type QueueKey = keyof typeof QUEUES;

export const redisConnection = () => ({ url: process.env.REDIS_URL ?? 'redis://localhost:6379' });

/** What every worker has in common. A job whose worker died is found once its lock of 30 seconds has ended, and at the second look. */
export const workerOptions = (concurrency: number): WorkerOptions => ({ connection: redisConnection(), concurrency, stalledInterval: 5_000 });

const DAY = 24 * 60 * 60;
/** Failed jobs stay for a month, so that an administrator can look at them and try again. */
export const JOB_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: DAY, count: 1_000 },
  removeOnFail: { age: 30 * DAY },
};

const queues = new Map<QueueKey, Queue>();

export function getQueue(key: QueueKey): Queue {
  let queue = queues.get(key);
  if (!queue) {
    queue = new Queue(QUEUES[key], { connection: redisConnection(), defaultJobOptions: JOB_OPTIONS });
    queues.set(key, queue);
  }
  return queue;
}

const PATIENCE_MS = 2_000;
/** BullMQ waits for Redis as long as it takes. Whoever asked for the work should not have to. */
export async function soon<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Redis does not answer')), PATIENCE_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export async function isOnItsWay(queue: Queue, jobId: string): Promise<boolean> {
  const state = await soon((async () => (await queue.getJob(jobId))?.getState())());
  return state !== undefined && !['completed', 'failed', 'unknown'].includes(state);
}

/**
 * Queues work that is written down in the database, unless a job for it is
 * still on its way (then the answer is false). A job that is over makes room:
 * BullMQ ignores a second one with the same id.
 */
export async function putInQueue(queue: Queue, name: string, jobId: string, data: object): Promise<boolean> {
  if (await isOnItsWay(queue, jobId)) return false;
  await soon(queue.remove(jobId));
  await soon(queue.add(name, data, { jobId }));
  return true;
}

/** How often work may vanish from the queue, for example with the server it runs on, before it counts as failed. */
export const MAX_REQUEUES = 3;
export const VANISHED = 'Berhenti di tengah jalan berkali-kali; mungkin server kehabisan memori saat mengerjakannya';

export async function closeQueues(): Promise<void> {
  const open = [...queues.values()];
  queues.clear();
  await Promise.all(open.map((queue) => queue.close()));
}
