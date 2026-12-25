import { describe, expect, it } from 'vitest';

import { oneByOne } from './one-by-one';

describe('oneByOne', () => {
  const later = () => new Promise((resolve) => setTimeout(resolve, 5));

  it('starts once more for all who ask while it runs, and never runs twice at a time', async () => {
    let [value, runs, atOnce, most] = [0, 0, 0, 0];
    const read = oneByOne(async () => {
      runs += 1;
      most = Math.max(most, (atOnce += 1));
      const seen = value;
      await later();
      atOnce -= 1;
      return seen;
    });
    value = 1;
    const first = read();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    value = 2;
    const others = Array.from({ length: 20 }, () => read());
    expect(await first).toBe(1);
    // Each sees what was there when it asked.
    expect(await Promise.all(others)).toEqual(Array.from({ length: 20 }, () => 2));
    expect([runs, most]).toEqual([2, 1]);
  });

  it('goes on after a failure, which only those hear who waited for it', async () => {
    let runs = 0;
    const work = oneByOne(async () => {
      runs += 1;
      await later();
      if (runs === 1) throw new Error('no');
      return runs;
    });
    const failed = work();
    await expect(failed).rejects.toThrow('no');
    expect(await work()).toBe(2);
  });
});
