import { beforeEach, describe, expect, it, vi } from 'vitest';

import { cacheHits, cacheMisses } from '../utils/metrics';

import { getCached, invalidateCaches } from './redis';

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
  beforeEach(() => {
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
});
