import type { AnalyticsOverview, AnalyticsRankedRegion } from "../types/analytics";

/** A region metric with every figure known; override what a test is about. */
export function regionMetric(overrides: Partial<AnalyticsRankedRegion> = {}): AnalyticsRankedRegion {
  return {
    regionId: "r1", regionCode: "3201", regionName: "Kota A", actual: 120, grossAmount: 120, targetedGross: 120, target: 100, variance: 20, achievementPercentage: 120,
    averageMonthly: 120, growthPercentage: 5, surplus: 20, deficit: 0, reportedMonths: 1, expectedMonths: 1, rank: 1, rankingValue: 120, ...overrides
  };
}

/** `/analytics/overview` of a month without any report. */
export function emptyOverview(period = "2025-08"): AnalyticsOverview {
  return {
    filters: { period, from: period, to: period, amountBasis: "gross", provinceIds: [], revenueTypes: [], rankingCriterion: "total" },
    kpis: {
      nationalTotal: null, grossTotal: null, shareTotal: null, netTotal: null, momGrowth: null, reportingCoverage: 0, reportingExpected: 514, reportingSubmitted: 0,
      unpublishedRegencies: 0
    },
    yearToDate: { from: `${period.slice(0, 4)}-01`, to: period, totalActual: null, totalTarget: null, achievementPercentage: null },
    monthlyTrend: [{ period, actual: null, cumulative: { actual: null, target: null, targetedGross: null }, target: null, targetedGross: null, variance: null, reportedRegencies: 0 }],
    topRegions: [],
    bottomRegions: [],
    targetVsActual: { from: period, to: period, totalActual: null, totalTarget: null, variance: null, achievementPercentage: null, regions: [] },
    crossProvinceComparison: [],
    comparison: {
      mode: "yoy", current: { from: period, to: period }, previous: { from: "2024-08", to: "2024-08" },
      total: { current: null, previous: null, percentage: null, reason: "not_reported" }, regions: []
    },
    anomalies: [],
    reportingMatrix: { summary: { expected: 514, reported: 0, missing: 514, delayed: 0, pending: 0, coveragePercentage: 0 }, periods: [period], regions: [] }
  };
}
