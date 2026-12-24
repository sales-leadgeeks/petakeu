import { describe, expect, it } from 'vitest';

import {
  normalizeAnalyticsRankingQuery,
  normalizeAnalyticsOverviewQuery,
  normalizeTargetListQuery,
  targetRegistrationSchema,
} from './analytics';

describe('analytics validation', () => {
  it('normalizes periods, defaults the rolling range, and parses province IDs', () => {
    const result = normalizeAnalyticsOverviewQuery(
      {
        period: '2025-08',
        provinceIds: '11111111-1111-4111-8111-111111111111,22222222-2222-4222-8222-222222222222',
      },
      new Date('2025-08-20T00:00:00Z'),
    );

    expect(result).toMatchObject({
      period: '2025-08',
      from: '2024-09',
      to: '2025-08',
      provinceIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
    });
  });

  it('rejects inverted or overlong ranges and accepts numeric target strings', () => {
    expect(() => normalizeTargetListQuery({ from: '2025-08', to: '2025-07' })).toThrow();
    expect(() => normalizeAnalyticsOverviewQuery({ from: '2020-01', to: '2025-01' })).toThrow();
    expect(targetRegistrationSchema.parse({
      regionId: '11111111-1111-4111-8111-111111111111',
      period: '2025-08',
      target: '1250000.50',
    }).target).toBe(1250000.5);
  });

  it('normalizes ranking filters and supports every ranking criterion', () => {
    const criteria = ['total', 'average_monthly', 'target_achievement', 'growth', 'surplus', 'deficit'] as const;
    for (const rankingCriterion of criteria) {
      const result = normalizeAnalyticsRankingQuery({
        from: '2025-01',
        to: '2025-03',
        rankingCriterion,
        amountBasis: 'net',
        limit: '25',
      });
      expect(result).toMatchObject({
        from: '2025-01',
        to: '2025-03',
        rankingCriterion,
        amountBasis: 'net',
        limit: 25,
        provinceIds: [],
      });
    }
  });

  it('treats metric as the amount basis and criterion as the ranking alias', () => {
    const result = normalizeAnalyticsRankingQuery({
      from: '2025-01',
      to: '2025-01',
      metric: 'share',
      criterion: 'monthly_average',
    });
    expect(result.amountBasis).toBe('share');
    expect(result.rankingCriterion).toBe('average_monthly');
  });
});
