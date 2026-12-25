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

  it('works an answer out once for all who ask before it is there, and gives each a copy of their own', async () => {
    let finish!: (value: { list: number[] }) => void;
    const compute = vi.fn(() => new Promise<{ list: number[] }>((resolve) => { finish = resolve; }));
    const asking = Array.from({ length: 5 }, () => getCached('geo:busy', compute));
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish({ list: [1] });
    const answers = await Promise.all(asking);
    expect(compute).toHaveBeenCalledOnce();
    answers[1].list.push(2);
    expect(answers.map(({ list }) => list.length)).toEqual([1, 2, 1, 1, 1]);
  });

  it('lets the others try for themselves when that failed, or when the data changed meanwhile', async () => {
    let calls = 0;
    const failsFirst = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (calls === 1) throw new Error('the database is away');
      return calls;
    };
    const [first, ...others] = await Promise.allSettled(Array.from({ length: 5 }, () => getCached('geo:fails', failsFirst)));
    expect([first.status, ...others.map(({ status }) => status)]).toEqual(['rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
    // One of them, not all at once on a database that is in trouble already.
    expect(calls).toBe(2);

    let finish!: (value: string) => void;
    const before = getCached('geo:changes', () => new Promise<string>((resolve) => { finish = resolve; }));
    await vi.waitFor(() => expect(finish).toBeDefined());
    const compute = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return 'after the change';
    });
    const waiting = Array.from({ length: 5 }, () => getCached('geo:changes', compute));
    await invalidateCaches();
    finish('before the change');
    expect(await before).toBe('before the change');
    expect(await Promise.all(waiting)).toEqual(Array.from({ length: 5 }, () => 'after the change'));
    expect(compute).toHaveBeenCalledOnce();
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
