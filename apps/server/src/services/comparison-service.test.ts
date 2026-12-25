import { describe, expect, it } from 'vitest';

import { findAnomaly, robustScore } from './anomaly-service';
import { compare, comparisonWindows } from './comparison-service';

import type { RegionSeries } from './revenue-read-model';

const region = (regionId: string, amounts: Record<string, number>, types: Record<string, string> = {}): RegionSeries => ({
  regionId, regionName: regionId, provinceId: 'p', provinceName: 'P',
  months: new Map(Object.entries(amounts).map(([month, amount]) => [month, { gross: `${amount}.00`, share: '0.00', net: `${amount}.00`, types: types[month] ?? 'setoran' }])),
});

describe('comparisonWindows', () => {
  it.each([
    ['2026-05', 'yoy', '2026-05', '2026-05', '2025-05', '2025-05'], ['2026-01', 'mom', '2026-01', '2026-01', '2025-12', '2025-12'],
    ['2026-05', 'qoq', '2026-04', '2026-05', '2026-01', '2026-02'], ['2026-01', 'qoq', '2026-01', '2026-01', '2025-10', '2025-10'], ['2026-03', 'qoq', '2026-01', '2026-03', '2025-10', '2025-12'],
  ] as const)('%s %s', (period, mode, from, to, previousFrom, previousTo) => {
    expect(comparisonWindows(period, mode)).toEqual({ current: { from, to }, previous: { from: previousFrom, to: previousTo } });
  });
});

describe('compare', () => {
  const yoy = comparisonWindows('2026-05', 'yoy');
  const qoq = comparisonWindows('2026-05', 'qoq');

  it('gives the change when both sides cover the same regions', () => {
    const series = [region('a', { '2025-05': 100, '2026-05': 150 }), region('b', { '2025-05': 100, '2026-05': 90 }), region('never', {})];
    expect(compare(series, yoy, 'gross')).toEqual({ current: 240, previous: 200, percentage: 20, reason: null });
  });

  it.each([
    ['nothing reported now', [region('a', { '2025-05': 1 })], 'not_reported'], ['nothing before', [region('a', { '2026-05': 1 })], 'no_previous'],
    ['a zero before', [region('a', { '2025-05': 0, '2026-05': 1 })], 'previous_zero'],
    ['other regions', [region('a', { '2025-05': 100, '2026-05': 100 }), region('b', { '2026-05': 900 })], 'different_regions'],
  ] as const)('gives a reason instead for %s', (_name, series, reason) => {
    expect(compare(series, yoy, 'gross')).toMatchObject({ percentage: null, reason });
  });

  it('wants the same months of a quarter, not just as many', () => {
    expect(compare([region('a', { '2026-01': 1, '2026-02': 1, '2026-04': 2, '2026-05': 2 })], qoq, 'gross')).toMatchObject({ percentage: 100 });
    expect(compare([region('a', { '2026-01': 1, '2026-05': 2 })], qoq, 'gross')).toMatchObject({ percentage: null, reason: 'different_months', differing: 1 });
  });

  it('does not take a type that is still missing for a fall', () => {
    const partly = region('a', { '2025-05': 1000, '2026-05': 110 }, { '2025-05': 'bphtb,pkb', '2026-05': 'pkb' });
    expect(compare([partly], yoy, 'gross')).toEqual({ current: 110, previous: 1000, percentage: null, reason: 'different_types', differing: 1 });
    expect(compare([region('b', { '2025-05': 1, '2026-05': 1 }), partly], yoy, 'gross')).toMatchObject({ percentage: null, reason: 'different_types', differing: 1 });
  });

  it('takes a reported zero now for what it is', () => {
    expect(compare([region('a', { '2025-05': 100, '2026-05': 0 })], yoy, 'gross')).toMatchObject({ percentage: -100, reason: null });
  });
});

describe('findAnomaly', () => {
  const config = { threshold: 3.5, minMonths: 6 };
  const history = (values: number[]) => Object.fromEntries(values.map((value, index) => [`2025-${String(index + 1).padStart(2, '0')}`, value]));
  const usual = [100, 102, 98, 101, 99, 103, 97, 100, 101, 99, 100, 102];

  it('explains an amount far above or below what is usual', () => {
    expect(findAnomaly(region('a', { ...history(usual), '2026-01': 200 }), '2026-01', 'gross', config)).toMatchObject({ direction: 'high', amount: 200, usual: 100, usualLow: 99, usualHigh: 101, months: 12 });
    expect(findAnomaly(region('a', { ...history(usual), '2026-01': 0 }), '2026-01', 'gross', config)).toMatchObject({ direction: 'low', amount: 0 });
    expect(findAnomaly(region('a', { ...history(usual), '2026-01': 105 }), '2026-01', 'gross', config)).toBeNull();
  });

  it('is not misled by an earlier odd month, as an average would be', () => {
    const spoiled = [...usual.slice(0, 11), 5_000];
    expect(findAnomaly(region('a', { ...history(spoiled), '2026-01': 200 }), '2026-01', 'gross', config)?.direction).toBe('high');
  });

  it('says nothing about a short history, a month without a report, or one that is further back', () => {
    expect(findAnomaly(region('a', { ...history(usual.slice(0, 5)), '2026-01': 900 }), '2026-01', 'gross', config)).toBeNull();
    expect(findAnomaly(region('a', history(usual)), '2026-01', 'gross', config)).toBeNull();
    // Only 2025-06 to 2025-12 count for May; five of them are not there.
    expect(findAnomaly(region('a', { ...history(usual.slice(0, 6)), '2026-06': 900 }), '2026-06', 'gross', config)).toBeNull();
  });

  it('uses the formula with its fallback', () => {
    // Median 3, MAD 1.
    expect(robustScore(10, [1, 2, 3, 4, 5])).toBeCloseTo(7 / 1.4826, 6);
    // MAD 0: mean deviation 10/6.
    expect(robustScore(20, [10, 10, 10, 10, 10, 20])).toBeCloseTo(10 / (1.2533 * (10 / 6)), 6);
    expect(robustScore(20, [10, 10, 10])).toBeNull();
  });
});
