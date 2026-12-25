import { describe, expect, it } from 'vitest';

import { demoMonth, demoMonths } from './demo-data';

const regions = Array.from({ length: 500 }, (_, index) => ({ code: String(1101 + index * 17), name: `Wilayah ${index}` }));
const LAST = '2026-11';

describe('demo data', () => {
  const months = demoMonths(LAST);
  const all = months.map((period) => demoMonth(regions, period, LAST));

  it('covers 24 months and is the same each time', () => {
    expect([months.length, months[0], months.at(-1)]).toEqual([24, '2024-12', LAST]);
    expect(demoMonth(regions, '2026-05', LAST)).toEqual(all[17]);
    // Also when it is made later, except for what is special about the last month.
    expect(demoMonth(regions, '2026-05', '2027-03')).toEqual(all[17]);
  });

  it('has what there is to see: gaps, zeros, odd amounts, and regions without a target', () => {
    const reporting = all.map((rows) => new Set(rows.map((row) => row.code)).size);
    expect(Math.min(...reporting.slice(0, -1))).toBeGreaterThan(450);
    expect(Math.max(...reporting)).toBeLessThan(500);
    expect(reporting.at(-1)).toBeLessThan(Math.min(...reporting.slice(0, -1)));
    expect(all.flat().filter((row) => row.amount === 0).length).toBeGreaterThan(20);
    expect(all.flat().every((row) => Number.isInteger(row.amount) && row.amount >= 0)).toBe(true);
    const before = new Map(all.at(-2)!.map((row) => [row.code + row.type, row.amount]));
    const jumps = all.at(-1)!.filter((row) => row.amount > 3 * (before.get(row.code + row.type) ?? Infinity) && before.get(row.code + row.type) !== 0);
    expect(jumps.length).toBeGreaterThan(5);
    expect(jumps.length).toBeLessThan(60);
    const withTarget = new Set(all.flat().filter((row) => row.target !== null).map((row) => row.code)).size;
    expect(withTarget).toBeGreaterThan(400);
    expect(withTarget).toBeLessThan(500);
  });
});
