import { Queue, type DefaultJobOptions } from 'bullmq';

/** Every BullMQ queue, with the same connection and the same rules for retries. */
export const QUEUES = {
  uploads: 'upload-processing',
  reports: 'report-generation',
  alerts: 'alert-evaluation',
} as const;
export type QueueKey = keyof typeof QUEUES;

export const redisConnection = () => ({ url: process.env.REDIS_URL ?? 'redis://localhost:6379' });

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

/**
 * For work that is written down in the database but may be missing from the
 * queue, because Redis was away or lost its memory. False when a job is still on its way.
 */
export async function putBackIfLost(queue: Queue, name: string, jobId: string, data: object): Promise<boolean> {
  const job = await queue.getJob(jobId);
  const state = await job?.getState();
  if (state && state !== 'completed' && state !== 'failed') return false;
  await job?.remove();
  await queue.add(name, data, { jobId });
  return true;
}

export async function closeQueues(): Promise<void> {
  const open = [...queues.values()];
  queues.clear();
  await Promise.all(open.map((queue) => queue.close()));
}
