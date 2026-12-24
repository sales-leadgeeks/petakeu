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
    filters: { period, from: period, to: period, amountBasis: "gross", rankingCriterion: "total" },
    kpis: {
      nationalTotal: null, grossTotal: null, shareTotal: null, netTotal: null, momGrowth: null, reportingCoverage: 0, reportingExpected: 514, reportingSubmitted: 0,
      unpublishedRegencies: 0, outlierRegions: []
    },
    yearToDate: { from: `${period.slice(0, 4)}-01`, to: period, totalActual: null, totalTarget: null, achievementPercentage: null },
    monthlyTrend: [{ period, actual: null, target: null, targetedGross: null, variance: null, reportedRegencies: 0 }],
    topRegions: [],
    bottomRegions: [],
    targetVsActual: { period, totalActual: null, totalTarget: null, variance: null, achievementPercentage: null, regions: [] },
    crossProvinceComparison: [],
    yoyComparison: { period, comparisonPeriod: "2024-08", currentTotal: null, previousTotal: null, growthPercentage: null },
    reportingMatrix: { periods: [period], regions: [] }
  };
}
