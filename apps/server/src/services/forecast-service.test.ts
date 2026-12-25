import { describe, expect, it } from 'vitest';

import { project } from './forecast-service';

/** Amounts of a year by month, times `level`. */
const year = (value: number, pattern: number[], level = 1): Array<[string, string]> => pattern.map((amount, index) => [`${value}-${String(index + 1).padStart(2, '0')}`, (amount * level).toFixed(2)]);
// PBB arrives after the letters go out: a quarter of the year by June, the rest in the second half.
const SEASON = [2, 2, 2, 3, 6, 10, 15, 25, 20, 8, 4, 3];
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe('project', () => {
  it('follows the season instead of extending the year so far', () => {
    const amounts = new Map([...year(2023, SEASON), ...year(2024, SEASON, 1.1), ...year(2025, SEASON, 1.2), ...year(2026, SEASON.slice(0, 6), 1.3)]);
    // Twice the first half would be 65; the pattern gives the 130 it is.
    expect(project(amounts, '2026-06')).toEqual({ toDate: 32.5, projected: 130, low: 130, high: 130, usualShare: 25, years: [2023, 2024, 2025], error: 0, reason: null });
  });

  it('widens the range by what it missed in earlier years', () => {
    const late = [1, 1, 1, 2, 4, 6, 15, 30, 25, 8, 4, 3];
    const amounts = new Map([...year(2024, SEASON), ...year(2025, late), ...year(2026, SEASON.slice(0, 6))]);
    const { projected, low, high, error, years } = project(amounts, '2026-06');
    expect(years).toEqual([2024, 2025]);
    // 2025 seen from 2024: 15 by June, a quarter of a year, so 60 instead of 100.
    expect(error).toBe(40);
    expect(low!).toBeLessThan(projected!);
    expect(high!).toBeGreaterThanOrEqual(Math.round(25 / (15 / sum(late))));
  });

  it.each([
    ['a gap this year', new Map([...year(2024, SEASON), ...year(2025, SEASON), ...year(2026, SEASON.slice(0, 6))].filter(([month]) => month !== '2026-02')), { reason: 'missing_months', missing: ['2026-02'], toDate: 23 }],
    ['one earlier year', new Map([...year(2025, SEASON), ...year(2026, SEASON.slice(0, 6))]), { reason: 'short_history' }],
    ['earlier years with gaps', new Map([...year(2024, SEASON), ...year(2025, SEASON), ...year(2026, SEASON.slice(0, 6))].filter(([month]) => month !== '2024-11')), { reason: 'short_history' }],
    ['nothing by this month in earlier years', new Map([...year(2024, [0, 0, ...SEASON.slice(2)]), ...year(2025, SEASON), ...year(2026, [5, 5])]), { reason: 'no_pattern' }],
  ] as const)('gives no projection for %s', (_name, amounts, expected) => {
    const period = [...amounts.keys()].at(-1)!;
    expect(project(amounts, period)).toMatchObject({ projected: null, ...expected });
  });
});
