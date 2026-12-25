import { beforeEach, describe, expect, it, vi } from 'vitest';

import { cacheHits, cacheMisses } from '../utils/metrics';

import { askRedis, getCached, invalidateCaches } from './redis';

const { store, client } = vi.hoisted(() => {
  const values = new Map<string, string>();
  return {
    store: values,
    client: {
      get: vi.fn(async (key: string) => values.get(key) ?? null),
      setEx: vi.fn(async (key: string, _ttl: number, value: string) => void values.set(key, value)),
      incr: vi.fn(async (key: string) => {
        const next = Number(values.get(key) ?? 0) + 1;
        values.set(key, String(next));
        return next;
      }),
      connect: vi.fn().mockResolvedValue(undefined),
      on: vi.fn(),
    },
  };
});

vi.mock('redis', () => ({ createClient: () => client }));
vi.mock('../utils/metrics', () => ({
  cacheHits: { inc: vi.fn() },
  cacheMisses: { inc: vi.fn() },
  redisOperationDuration: { observe: vi.fn() },
}));

describe('getCached', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    store.clear();
    // Forgets that Redis was away in an earlier test.
    await invalidateCaches();
    vi.clearAllMocks();
    store.clear();
  });

  it('computes once and then answers from the cache', async () => {
    const compute = vi.fn().mockResolvedValue({ total: 5 });
    expect(await getCached('geo:x', compute)).toEqual({ total: 5 });
    expect(await getCached('geo:x', compute)).toEqual({ total: 5 });
    expect(compute).toHaveBeenCalledOnce();
    expect(cacheMisses.inc).toHaveBeenCalledOnce();
    expect(cacheHits.inc).toHaveBeenCalledOnce();
  });

  it('recomputes a corrupt entry without counting a hit', async () => {
    store.set('petakeu:0:geo:x', 'invalid-json{{{');
    expect(await getCached('geo:x', async () => ({ total: 6 }))).toEqual({ total: 6 });
    expect(cacheHits.inc).not.toHaveBeenCalled();
  });

  it('never serves an answer that was computed while the data changed', async () => {
    let finish!: (value: number) => void;
    const slow = getCached('fiscal:rank', () => new Promise<number>((resolve) => { finish = resolve; }));
    await vi.waitFor(() => expect(finish).toBeDefined());
    await invalidateCaches();
    finish(1);
    expect(await slow).toBe(1);
    expect(await getCached('fiscal:rank', async () => 2)).toBe(2);
  });

  it('answers from the source while Redis is away', async () => {
    client.get.mockRejectedValueOnce(new Error('offline'));
    expect(await getCached('geo:x', async () => 7)).toBe(7);
    expect(client.setEx).not.toHaveBeenCalled();
  });

  it('does not wait for a Redis that is silent, and leaves it alone for a while', async () => {
    vi.useFakeTimers();
    try {
      client.get.mockImplementationOnce(() => new Promise(() => undefined));
      const answer = getCached('geo:x', async () => 8);
      await vi.advanceTimersByTimeAsync(500);
      expect(await answer).toBe(8);
      expect(await getCached('geo:x', async () => 9)).toBe(9);
      expect(client.get).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await askRedis((redis) => redis.get('x'))).toBeNull();
      expect(client.get).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
