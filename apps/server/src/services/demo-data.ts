import { createHash } from 'node:crypto';

import { addMonths, listMonths } from '../utils/period';

/** Whoever this account uploaded as is nobody: figures under it are invented. */
export const DEMO_ACTOR = 'system:demo';

export interface DemoRegion {
  code: string;
  name: string;
}
export interface DemoRow {
  code: string;
  name: string;
  period: string;
  type: string;
  amount: number;
  target: number | null;
}

/** Usual size next to each other, and the month in which most is paid. */
const TYPES = [
  { name: 'PKB', weight: 1, peak: 6, swing: 0.15 },
  { name: 'BBNKB', weight: 0.6, peak: 11, swing: 0.25 },
  { name: 'PBB-P2', weight: 0.8, peak: 8, swing: 0.7 },
  { name: 'BPHTB', weight: 0.7, peak: 12, swing: 0.3 },
] as const;

/** 0 to 1. The same words give the same number on every computer and in every year. */
function chance(...words: Array<string | number>): number {
  return createHash('sha256').update(words.join('|')).digest().readUInt32BE(0) / 2 ** 32;
}

const monthOf = (period: string) => Number(period.slice(5));
const yearOf = (period: string) => Number(period.slice(0, 4));

/** What a region would collect of a type in a month if nothing special happened. */
function usual(code: string, type: (typeof TYPES)[number], period: string): number {
  // A few large cities and many small kabupaten; a kota (71 and up) collects more than its size suggests.
  const size = 4e8 * Math.exp(chance(code, 'size') * 3) * (Number(code.slice(2)) > 70 ? 1.8 : 1);
  const growth = 1.02 + chance(code, 'growth') * 0.1;
  const season = 1 + type.swing * Math.cos(((monthOf(period) - type.peak) * Math.PI) / 6);
  return size * type.weight * growth ** (yearOf(period) - 2024 + monthOf(period) / 12) * season;
}

const thousands = (amount: number) => Math.round(amount / 1000) * 1000;

/**
 * One month of invented figures. Not everything is well, or there would be
 * nothing to see: some regions do not report, more of them in the last month,
 * some report nothing collected, and in the last month a few amounts are far
 * from usual.
 */
export function demoMonth(regions: readonly DemoRegion[], period: string, last: string): DemoRow[] {
  return regions.flatMap(({ code, name }) => {
    // Some are usually late, and then late with everything.
    const absent = chance(code, period, 'absent') < (chance(code, 'late') < 0.05 ? 0.4 : 0.02);
    const missing = absent || (period === last && chance(code, last, 'not yet') < 0.12);
    const odd = period === last ? chance(code, last, 'odd') : 1;
    const withTarget = chance(code, 'target') > 0.08;
    return TYPES.flatMap((type) => {
      // Some never report one of the types.
      if (missing || chance(code, type.name, 'never') < 0.02) return [];
      const noise = 0.95 + chance(code, type.name, period, 'noise') * 0.1;
      const factor = chance(code, type.name, period, 'zero') < 0.004 ? 0 : odd < 0.012 ? 5 : odd < 0.02 ? 0.05 : 1;
      const target = withTarget ? thousands(((usual(code, type, period) + usual(code, type, addMonths(period, -12))) / 2) * (1.02 + chance(code, 'ambition') * 0.15)) : null;
      return [{ code, name, period, type: type.name, amount: thousands(usual(code, type, period) * noise * factor), target }];
    });
  });
}

export const demoMonths = (last: string, count = 24): string[] => listMonths(addMonths(last, 1 - count), last);
