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

async function timedRedisOperation<T>(
  operation: 'get' | 'set_ex' | 'incr',
  keyType: string,
  action: () => Promise<T>
): Promise<T> {
  const startedAt = process.hrtime.bigint();
  try {
    return await action();
  } finally {
    redisOperationDuration?.observe(
      { operation, key_type: keyType },
      Number(process.hrtime.bigint() - startedAt) / 1e9
    );
  }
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

export async function shutdownRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
}

/** Part of every cache key. Raising it retires all cached figures at once. */
const GENERATION_KEY = 'petakeu:cache-generation';
const DEFAULT_TTL_SECONDS = 300;

/**
 * Reads through the cache. An answer computed from data that has since changed
 * is stored under the old generation, where nobody looks for it any more.
 */
export async function getCached<T>(key: string, fetchFn: () => Promise<T>, options: { ttl?: number } = {}): Promise<T> {
  const client = getRedisClient();
  const keyType = cacheKeyType(key);
  let fullKey: string | null = null;

  try {
    const generation = (await timedRedisOperation('get', keyType, () => client.get(GENERATION_KEY))) ?? '0';
    fullKey = `petakeu:${generation}:${key}`;
    const cached = await timedRedisOperation('get', keyType, () => client.get(fullKey!));
    if (cached !== null) {
      const data = JSON.parse(cached) as T;
      cacheHits.inc({ cache_type: 'redis' });
      return data;
    }
  } catch (error) {
    logger.warn({ err: error, key_type: keyType }, '[cache] Get failed');
  }

  cacheMisses.inc({ cache_type: 'redis' });
  const data = await fetchFn();

  if (fullKey) {
    try {
      await timedRedisOperation('set_ex', keyType, () => client.setEx(fullKey!, options.ttl ?? DEFAULT_TTL_SECONDS, JSON.stringify(data)));
    } catch (error) {
      logger.warn({ err: error, key_type: keyType }, '[cache] Set failed');
    }
  }
  return data;
}

/** Call after any change to revenue, targets, notes, publication or regions. Old entries expire by themselves. */
export async function invalidateCaches(): Promise<void> {
  try {
    const client = await connectedRedisClient();
    await timedRedisOperation('incr', 'other', () => client.incr(GENERATION_KEY));
  } catch (error) {
    logger.warn({ err: error }, '[cache] Invalidate failed; entries expire within their TTL');
  }
}
