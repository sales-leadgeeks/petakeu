import { getPgPool } from '../db/postgres';
import { connectedRedisClient } from '../db/redis';
import { checkStorageHealth } from '../services/storage-service';
import { getQueue, soon } from '../jobs/queues';
import { logger } from '../utils/logger';
import { EnvConfig } from '../config/env';

export interface HealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  checks: Record<string, ComponentHealth>;
  timestamp: string;
  uptime: number;
}

export interface ComponentHealth {
  status: 'healthy' | 'degraded' | 'unhealthy';
  latencyMs?: number;
  details?: Record<string, unknown>;
  error?: string;
  /** The queues work, but nobody takes anything out of them. */
  withoutWorker?: boolean;
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutErrorMsg: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutErrorMsg)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer!);
  }
}

export async function checkDatabase(): Promise<ComponentHealth> {
  const start = Date.now();
  const query = 'SELECT 1 AS alive, PostGIS_Version() AS postgis_version';
  try {
    const pool = getPgPool();
    const result = await pool.query(query);
    const postgisVersion = result.rows[0]?.postgis_version ?? '3.4.0';
    return {
      status: 'healthy',
      latencyMs: Date.now() - start,
      details: { query, postgisVersion }
    };
  } catch (error) {
    logger.error({ err: error }, 'Database health check failed');
    return {
      status: 'unhealthy',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

async function answers(name: string, ask: () => Promise<unknown>): Promise<ComponentHealth> {
  const start = Date.now();
  try {
    await ask();
    return { status: 'healthy', latencyMs: Date.now() - start };
  } catch (error) {
    logger.error({ err: error }, `${name} health check failed`);
    return { status: 'degraded', latencyMs: Date.now() - start, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/** The Redis of the queues. Without it uploads and reports are taken, and wait. BullMQ has no ping; this reads one small field. */
export const checkRedis = () => answers('Redis', () => soon(getQueue('uploads').isPaused()));

/** The Redis of cached figures and request limits, which may be a server of its own. Without it everything is right, and slower. */
export const checkCache = () => answers('Cache', async () => (await connectedRedisClient()).ping());

export async function checkStorage(): Promise<ComponentHealth> {
  const start = Date.now();
  const buckets = [
    process.env.STORAGE_BUCKET ?? 'uploads',
    process.env.STORAGE_REPORTS_BUCKET ?? 'reports'
  ];
  try {
    const healthy = await checkStorageHealth();
    if (!healthy) {
      return {
        status: 'degraded',
        latencyMs: Date.now() - start,
        details: { provider: 'MinIO/S3', buckets },
        error: 'Storage health check failed'
      };
    }
    return {
      status: 'healthy',
      latencyMs: Date.now() - start,
      details: { provider: 'MinIO/S3', buckets }
    };
  } catch (error) {
    logger.error({ err: error }, 'Storage health check failed');
    return {
      status: 'degraded',
      latencyMs: Date.now() - start,
      details: { provider: 'MinIO/S3', buckets },
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

export async function checkQueue(): Promise<ComponentHealth> {
  const start = Date.now();
  try {
    const [uploadCounts, reportCounts, uploadWorkers, reportWorkers] = await Promise.all([
      getQueue('uploads').getJobCounts('active', 'waiting', 'completed', 'failed'),
      getQueue('reports').getJobCounts('active', 'waiting', 'completed', 'failed'),
      getQueue('uploads').getWorkersCount(),
      getQueue('reports').getWorkersCount()
    ]);
    const withoutWorker = uploadWorkers === 0 || reportWorkers === 0;

    return {
      status: withoutWorker ? 'degraded' : 'healthy',
      latencyMs: Date.now() - start,
      ...(withoutWorker ? { withoutWorker, error: 'No worker is connected' } : {}),
      details: {
        workers: Math.min(uploadWorkers, reportWorkers),
        uploadQueue: {
          active: uploadCounts.active ?? 0,
          waiting: uploadCounts.waiting ?? 0,
          completed: uploadCounts.completed ?? 0,
          failed: uploadCounts.failed ?? 0,
        },
        reportQueue: {
          active: reportCounts.active ?? 0,
          waiting: reportCounts.waiting ?? 0,
          completed: reportCounts.completed ?? 0,
          failed: reportCounts.failed ?? 0,
        }
      }
    };
  } catch (error) {
    logger.error({ err: error }, 'Queue health check failed');
    return {
      status: 'degraded',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

export async function performHealthChecks(env?: EnvConfig): Promise<HealthCheckResult> {
  const [database, redis, cache, storage, queue] = await Promise.all([
    withTimeout(checkDatabase(), 5000, 'Database health check timed out after 5000ms').catch((err: Error) => ({
      status: 'unhealthy' as const,
      error: err.message
    })),
    withTimeout(checkRedis(), 5000, 'Redis health check timed out after 5000ms').catch((err: Error) => ({
      status: 'degraded' as const,
      error: err.message
    })),
    withTimeout(checkCache(), 5000, 'Cache health check timed out after 5000ms').catch((err: Error) => ({
      status: 'degraded' as const,
      error: err.message
    })),
    withTimeout(checkStorage(), 5000, 'Storage health check timed out after 5000ms').catch((err: Error) => ({
      status: 'degraded' as const,
      error: err.message
    })),
    withTimeout(checkQueue(), 5000, 'Queue health check timed out after 5000ms').catch((err: Error) => ({
      status: 'degraded' as const,
      error: err.message
    }))
  ]);

  const checks: Record<string, ComponentHealth> = { database, redis, cache, storage, queue };

  // Only without the database there is nothing to show. Everything else that is away leaves part of the work undone.
  const status = database.status === 'unhealthy' ? 'unhealthy' : Object.values(checks).every((check) => check.status === 'healthy') ? 'healthy' : 'degraded';

  return {
    status,
    checks,
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  };
}

export interface ReadinessCheckResult {
  ready: boolean;
  checks: Record<string, ComponentHealth>;
  timestamp: string;
}

export async function performReadinessChecks(env?: EnvConfig): Promise<ReadinessCheckResult> {
  const health = await performHealthChecks(env);
  const ready = health.status !== 'unhealthy';

  return {
    ready,
    checks: health.checks,
    timestamp: health.timestamp
  };
}

export interface LivenessCheckResult {
  alive: boolean;
  timestamp: string;
  uptime: number;
}

export function performLivenessCheck(): LivenessCheckResult {
  return {
    alive: true,
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  };
}