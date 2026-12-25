import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

import { getPgPool } from '../db/postgres';
import { connectedRedisClient } from '../db/redis';
import { getQueue } from '../jobs/queues';
import { createApp } from '../server';
import { checkStorageHealth } from '../services/storage-service';

import {
  checkCache,
  checkDatabase,
  checkRedis,
  checkStorage,
  checkQueue,
  performHealthChecks,
  performReadinessChecks,
  performLivenessCheck,
  withTimeout,
} from './health';

import type { Server } from 'http';

type MockPool = { query: ReturnType<typeof vi.fn> };
type MockRedis = { ping: ReturnType<typeof vi.fn> };
type MockQueue = { isPaused: ReturnType<typeof vi.fn>; getJobCounts: ReturnType<typeof vi.fn>; getWorkersCount: ReturnType<typeof vi.fn> };
type HealthResponse = {
  status: string;
  checks: Record<string, { status: string }>;
};

vi.mock('../db/postgres', () => {
  const mockPool = {
    query: vi.fn(),
  };
  return {
    getPgPool: () => mockPool,
  };
});

vi.mock('../db/redis', () => {
  const mockRedis = {
    ping: vi.fn(),
  };
  return {
    connectedRedisClient: () => mockRedis,
  };
});

vi.mock('../services/storage-service', () => {
  return {
    checkStorageHealth: vi.fn(),
  };
});

vi.mock('../jobs/queues', () => {
  const queue = () => ({ isPaused: vi.fn(), getJobCounts: vi.fn(), getWorkersCount: vi.fn() });
  const queues = { uploads: queue(), reports: queue(), alerts: queue() };
  return { QUEUES: { uploads: 'u', reports: 'r', alerts: 'a' }, soon: (work: Promise<unknown>) => work, getQueue: (key: keyof typeof queues) => queues[key], putInQueue: vi.fn(), isOnItsWay: vi.fn() };
});

describe('Health Probes Unit & Integration Tests', () => {
  let mockPgPool: MockPool;
  let mockRedisClient: MockRedis;
  let mockUploadQueue: MockQueue;
  let mockReportQueue: MockQueue;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPgPool = getPgPool() as unknown as MockPool;
    mockRedisClient = connectedRedisClient() as unknown as MockRedis;
    mockUploadQueue = getQueue('uploads') as unknown as MockQueue;
    mockReportQueue = getQueue('reports') as unknown as MockQueue;

    // Default healthy mock implementations
    mockPgPool.query.mockResolvedValue({
      rows: [{ alive: 1, postgis_version: '3.4.0' }],
    });
    mockRedisClient.ping.mockResolvedValue('PONG');
    mockUploadQueue.isPaused.mockResolvedValue(false);
    vi.mocked(checkStorageHealth).mockResolvedValue(true);
    mockUploadQueue.getJobCounts.mockResolvedValue({ active: 0, waiting: 0, completed: 10, failed: 0 });
    mockReportQueue.getJobCounts.mockResolvedValue({ active: 0, waiting: 0, completed: 5, failed: 0 });
    mockUploadQueue.getWorkersCount.mockResolvedValue(2);
    mockReportQueue.getWorkersCount.mockResolvedValue(1);
  });

  describe('checkDatabase', () => {
    it('returns healthy status with postgisVersion when query succeeds', async () => {
      const result = await checkDatabase();
      expect(result.status).toBe('healthy');
      expect(result.details).toEqual({
        query: 'SELECT 1 AS alive, PostGIS_Version() AS postgis_version',
        postgisVersion: '3.4.0',
      });
      expect(result.latencyMs).toBeTypeOf('number');
    });

    it('returns unhealthy status when database query fails', async () => {
      mockPgPool.query.mockRejectedValue(new Error('DB Connection Refused'));
      const result = await checkDatabase();
      expect(result.status).toBe('unhealthy');
      expect(result.error).toBe('DB Connection Refused');
    });
  });

  describe('checkRedis and checkCache', () => {
    it('ask the two servers apart', async () => {
      expect([(await checkRedis()).status, (await checkCache()).status]).toEqual(['healthy', 'healthy']);
      mockRedisClient.ping.mockRejectedValue(new Error('cache away'));
      expect([(await checkRedis()).status, (await checkCache()).error]).toEqual(['healthy', 'cache away']);
      mockRedisClient.ping.mockResolvedValue('PONG');
      mockUploadQueue.isPaused.mockRejectedValue(new Error('queues away'));
      expect([(await checkRedis()).error, (await checkCache()).status]).toEqual(['queues away', 'healthy']);
    });
  });

  describe('checkStorage', () => {
    it('returns healthy status when storage check returns true', async () => {
      const result = await checkStorage();
      expect(result.status).toBe('healthy');
      expect(result.details).toEqual({
        provider: 'MinIO/S3',
        buckets: ['uploads', 'reports'],
      });
    });

    it('returns degraded status when storage check returns false', async () => {
      vi.mocked(checkStorageHealth).mockResolvedValue(false);
      const result = await checkStorage();
      expect(result.status).toBe('degraded');
      expect(result.error).toBe('Storage health check failed');
    });

    it('returns degraded status when storage check throws error', async () => {
      vi.mocked(checkStorageHealth).mockRejectedValue(new Error('S3 Unreachable'));
      const result = await checkStorage();
      expect(result.status).toBe('degraded');
      expect(result.error).toBe('S3 Unreachable');
    });
  });

  describe('checkQueue', () => {
    it('returns healthy status with job counts for queues', async () => {
      const result = await checkQueue();
      expect(result.status).toBe('healthy');
      expect(result.details).toEqual({
        workers: 1,
        uploadQueue: { active: 0, waiting: 0, completed: 10, failed: 0 },
        reportQueue: { active: 0, waiting: 0, completed: 5, failed: 0 },
      });
    });

    it('is degraded while no worker takes jobs out', async () => {
      mockReportQueue.getWorkersCount.mockResolvedValue(0);
      expect(await checkQueue()).toMatchObject({ status: 'degraded', withoutWorker: true });
    });

    it('returns degraded status when queue check throws error', async () => {
      mockUploadQueue.getJobCounts.mockRejectedValue(new Error('Redis Queue Connection Failed'));
      const result = await checkQueue();
      expect(result.status).toBe('degraded');
      expect(result.error).toBe('Redis Queue Connection Failed');
    });
  });

  describe('performHealthChecks', () => {
    it('returns healthy when all components are healthy', async () => {
      const result = await performHealthChecks();
      expect(result.status).toBe('healthy');
      expect(result.checks.database.status).toBe('healthy');
      expect(result.checks.redis.status).toBe('healthy');
      expect(result.checks.storage.status).toBe('healthy');
      expect(result.checks.queue.status).toBe('healthy');
      expect(result.timestamp).toBeDefined();
      expect(result.uptime).toBeTypeOf('number');
    });

    it('returns degraded when DB and Redis are healthy but storage is degraded', async () => {
      vi.mocked(checkStorageHealth).mockResolvedValue(false);
      const result = await performHealthChecks();
      expect(result.status).toBe('degraded');
      expect(result.checks.database.status).toBe('healthy');
      expect(result.checks.redis.status).toBe('healthy');
      expect(result.checks.storage.status).toBe('degraded');
    });

    it('returns degraded when DB and Redis are healthy but queue is degraded', async () => {
      mockUploadQueue.getJobCounts.mockRejectedValue(new Error('Queue Error'));
      const result = await performHealthChecks();
      expect(result.status).toBe('degraded');
      expect(result.checks.queue.status).toBe('degraded');
    });

    it('returns unhealthy when database is unhealthy', async () => {
      mockPgPool.query.mockRejectedValue(new Error('DB Failure'));
      const result = await performHealthChecks();
      expect(result.status).toBe('unhealthy');
      expect(result.checks.database.status).toBe('unhealthy');
    });

    it('is degraded, and still ready, without either Redis', async () => {
      mockRedisClient.ping.mockRejectedValue(new Error('Redis Failure'));
      expect(await performHealthChecks()).toMatchObject({ status: 'degraded', checks: { cache: { status: 'degraded' }, redis: { status: 'healthy' } } });
      mockUploadQueue.isPaused.mockRejectedValue(new Error('Redis Failure'));
      expect(await performHealthChecks()).toMatchObject({ status: 'degraded', checks: { redis: { status: 'degraded' } } });
      expect((await performReadinessChecks()).ready).toBe(true);
    });
  });

  describe('withTimeout', () => {
    it('resolves with the promise result if completed before timeout', async () => {
      const fastPromise = Promise.resolve({ status: 'healthy' as const });
      const result = await withTimeout(fastPromise, 1000, 'Timed out');
      expect(result).toEqual({ status: 'healthy' });
    });

    it('rejects with error message if promise does not complete within timeout', async () => {
      const slowPromise = new Promise<{ status: 'healthy' }>((resolve) => {
        setTimeout(() => resolve({ status: 'healthy' }), 50);
      });
      await expect(withTimeout(slowPromise, 10, 'Timed out')).rejects.toThrow('Timed out');
    });
  });

  describe('performReadinessChecks & performLivenessCheck', () => {
    it('returns ready true when healthy', async () => {
      const result = await performReadinessChecks();
      expect(result.ready).toBe(true);
    });

    it('returns ready false when DB is unhealthy', async () => {
      mockPgPool.query.mockRejectedValue(new Error('DB Failure'));
      const result = await performReadinessChecks();
      expect(result.ready).toBe(false);
    });

    it('returns liveness info', () => {
      const result = performLivenessCheck();
      expect(result.alive).toBe(true);
    });
  });

  describe('HTTP Endpoints GET /healthz and GET /health', () => {
    let server: Server;
    let baseUrl: string;

    beforeEach(async () => {
      const app = await createApp();
      await new Promise<void>((resolve) => {
        server = app.listen(0, () => {
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          baseUrl = `http://localhost:${port}`;
          resolve();
        });
      });
    });

    afterEach(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('GET /healthz returns 200 when overall status is healthy', async () => {
      const res = await fetch(`${baseUrl}/healthz`);
      expect(res.status).toBe(200);
      // Anyone may ask, so the answer names no components.
      expect(await res.json()).toEqual({ status: 'healthy' });
      expect(await (await fetch(`${baseUrl}/live`)).json()).toEqual({ alive: true });
      expect(await (await fetch(`${baseUrl}/ready`)).json()).toEqual({ ready: true });
    });

    it('serves metrics only with the token, and never without one in production', async () => {
      const metrics = (token?: string) => fetch(`${baseUrl}/metrics`, { headers: token ? { authorization: `Bearer ${token}` } : {} }).then((res) => res.status);
      expect(await metrics()).toBe(200);
      vi.stubEnv('NODE_ENV', 'production');
      expect(await metrics()).toBe(404);
      vi.stubEnv('METRICS_TOKEN', 'token-untuk-prometheus');
      expect(await fetch(`${baseUrl}/metrics`, { headers: { authorization: 'Bearer \u00e9' } }).then((res) => res.status)).toBe(401);
      expect(await Promise.all([metrics(), metrics('salah'), metrics('token-untuk-prometheu'), metrics('token-untuk-prometheus')])).toEqual([401, 401, 401, 200]);
      vi.unstubAllEnvs();
    });

    it('tells browsers to keep nothing but figures, and runs no scripts of its own', async () => {
      const cached = async (address: string) => (await fetch(`${baseUrl}${address}`)).headers.get('cache-control');
      for (const address of ['/api/geo/choropleth', '/api/v1/analytics/overview', '/api/rank?period=x']) expect(await cached(address), address).toBe('private, no-cache');
      for (const address of ['/api/users', '/api/audit-logs', '/api/uploads', '/api/rankings', '/api/nowhere']) expect(await cached(address), address).toBe('no-store');
      const res = await fetch(`${baseUrl}/api/auth/options`);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-powered-by')).toBeNull();
      const tooLong = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'x'.repeat(1_100_000) }) });
      expect(tooLong.status).toBe(413);
    });

    it('GET /healthz returns 200 when overall status is degraded', async () => {
      vi.mocked(checkStorageHealth).mockResolvedValue(false);
      const res = await fetch(`${baseUrl}/healthz`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as HealthResponse;
      expect(data.status).toBe('degraded');
    });

    it('GET /healthz returns 503 when DB is unhealthy', async () => {
      mockPgPool.query.mockRejectedValue(new Error('DB Down'));
      const res = await fetch(`${baseUrl}/healthz`);
      expect(res.status).toBe(503);
      const data = (await res.json()) as HealthResponse;
      expect(data.status).toBe('unhealthy');
    });

    it('GET /healthz returns 200 without Redis, because the site works', async () => {
      mockRedisClient.ping.mockRejectedValue(new Error('Redis Down'));
      const res = await fetch(`${baseUrl}/healthz`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as HealthResponse;
      expect(data.status).toBe('degraded');
    });

    it('GET /health returns 200 when healthy', async () => {
      const res = await fetch(`${baseUrl}/health`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as HealthResponse;
      expect(data.status).toBe('healthy');
    });
  });
});
