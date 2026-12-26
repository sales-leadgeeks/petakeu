import { createClient, RedisClientType } from 'redis';

import { loadEnv } from '../config/env';
import { logger } from '../utils/logger';
import { cacheHits, cacheMisses, redisOperationDuration } from '../utils/metrics';

const env = loadEnv();

let redisClient: RedisClientType | null = null;
let connecting: Promise<unknown> = Promise.resolve();
const CONNECT_WAIT_MS = 2000;

const CACHE_KEY_TYPES = new Set(['geo', 'regions', 'fiscal', 'analytics', 'defisitwatch', 'rankfin']);

function cacheKeyType(key: string): string {
  const type = key.split(':', 1)[0];
  return CACHE_KEY_TYPES.has(type) ? type : 'other';
}

export function getRedisClient(): RedisClientType {
  if (!redisClient) {
    redisClient = createClient({
      // Figures that may be thrown away when memory is short; the queues need a Redis that never does that.
      url: process.env.REDIS_CACHE_URL || env.redisUrl || 'redis://localhost:6379',
      // Fail at once while Redis is away, so requests go to the database instead of waiting.
      disableOfflineQueue: true,
    });

    redisClient.on('error', (err) => {
      logger.error({ err }, '[redis] Client error');
    });

    connecting = redisClient.connect().catch((err) => {
      logger.error({ err }, '[redis] Connection failed');
    });
  }
  return redisClient;
}

/** The client once its first connection attempt has finished; commands before that fail. */
export async function connectedRedisClient(): Promise<RedisClientType> {
  const client = getRedisClient();
  await Promise.race([connecting, new Promise((resolve) => setTimeout(resolve, CONNECT_WAIT_MS).unref())]);
  return client;
}

/** A request waits this long for Redis at most; then this process does without it for a while. */
const PATIENCE_MS = 500;
const REST_MS = 5_000;
let restUntil = 0;

/**
 * Null when Redis does not answer in time: it may be gone, or silent, which is
 * worse. Only for what can be done without: cached figures and counters.
 */
export async function askRedis<T>(ask: (client: RedisClientType) => Promise<T>): Promise<T | null> {
  if (Date.now() < restUntil) return null;
  let timer: NodeJS.Timeout | undefined;
  const answer = connectedRedisClient().then(ask);
  // It may still fail after nobody waits for it any more.
  answer.catch(() => undefined);
  try {
    return await Promise.race([answer, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Redis did not answer in time')), PATIENCE_MS); })]);
  } catch (err) {
    restUntil = Date.now() + REST_MS;
    logger.warn({ err }, '[redis] Not available; going on without it');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function timed<T>(operation: 'get' | 'set_ex' | 'incr', keyType: string, ask: (client: RedisClientType) => Promise<T>): Promise<T | null> {
  const startedAt = process.hrtime.bigint();
  const answer = await askRedis(ask);
  redisOperationDuration?.observe({ operation, key_type: keyType }, Number(process.hrtime.bigint() - startedAt) / 1e9);
  return answer;
}

export async function shutdownRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.close();
    redisClient = null;
  }
}

/** Part of every cache key. Raising it retires all cached figures at once. */
const GENERATION_KEY = 'petakeu:cache-generation';
const DEFAULT_TTL_SECONDS = 300;

/** Answers that this process is working on. */
const underway = new Map<string, Promise<void>>();
/** For the answer of another: how often, since the data may change or a query fail meanwhile, and how long. */
const MOST_WAITS = 3;
const LONGEST_WAIT_MS = 15_000;

/**
 * Reads through the cache. An answer computed from data that has since changed
 * is stored under the old generation, where nobody looks for it any more. When
 * many ask the same before it is there, one works it out and the others wait.
 */
export async function getCached<T>(key: string, fetchFn: () => Promise<T>, options: { ttl?: number } = {}, waits = 0): Promise<T> {
  const keyType = cacheKeyType(key);
  // One question for both: the name of the entry depends on the generation.
  const found = await timed('get', keyType, async (client) => {
    const fullKey = `petakeu:${(await client.get(GENERATION_KEY)) ?? '0'}:${key}`;
    return { fullKey, cached: await client.get(fullKey) };
  });
  if (found?.cached) {
    try {
      const data = JSON.parse(found.cached) as T;
      cacheHits.inc({ cache_type: 'redis' });
      return data;
    } catch (error) {
      logger.warn({ err: error, key_type: keyType }, '[cache] Entry cannot be read');
    }
  }

  const other = found && waits < MOST_WAITS ? underway.get(found.fullKey) : undefined;
  if (other) {
    let timer: NodeJS.Timeout | undefined;
    const inTime = await Promise.race([other.then(() => true), new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), LONGEST_WAIT_MS); })]);
    clearTimeout(timer);
    return getCached(key, fetchFn, options, inTime ? waits + 1 : MOST_WAITS);
  }

  cacheMisses.inc({ cache_type: 'redis' });
  // Without Redis nobody can tell whether the data has changed since, so everyone asks for themselves.
  if (!found) return fetchFn();
  const { fullKey } = found;
  const answer = fetchFn();
  const stored: Promise<void> = answer
    .then((data) => timed('set_ex', keyType, (client) => client.setEx(fullKey, options.ttl ?? DEFAULT_TTL_SECONDS, JSON.stringify(data))))
    .then(() => undefined, () => undefined)
    .finally(() => {
      if (underway.get(fullKey) === stored) underway.delete(fullKey);
    });
  underway.set(fullKey, stored);
  await stored;
  return answer;
}

/**
 * Call after any change to revenue, targets, notes, publication or regions. Old
 * entries expire by themselves, within minutes if Redis cannot be told.
 */
export async function invalidateCaches(): Promise<void> {
  // Told even while this process does without Redis: others may be reading old figures from it.
  restUntil = 0;
  await timed('incr', 'other', (client) => client.incr(GENERATION_KEY));
}
