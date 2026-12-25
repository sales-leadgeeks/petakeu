/**
 * Wire contract of `/analytics/*` (see `apps/server/src/types/analytics.ts`).
 *
 * Null means "cannot be known": the region did not report, has no target, or
 * has no earlier figure. It never means zero, so the UI shows "—" for it.
 */
import type { Anomaly, Comparison, ComparisonMode, ComparisonWindows } from "./comparison";

export type AnalyticsAmountBasis = "gross" | "share" | "net";

/** `monthly_average` is the URL and saved-view name of the server's `average_monthly`. */
export type AnalyticsRankingCriterion = "total" | "monthly_average" | "target_achievement" | "growth" | "surplus" | "deficit";

export type ReportingStatus = "reported" | "missing" | "delayed" | "pending";

export interface AnalyticsRegionMetric {
  regionId: string;
  regionCode: string;
  regionName: string;
  provinceId?: string;
  provinceName?: string;
  /** In the requested basis. */
  actual: number | null;
  grossAmount: number | null;
  target: number | null;
  /** Gross revenue of the months and types that have a target; variance and achievement compare this. */
  targetedGross: number | null;
  variance: number | null;
  achievementPercentage: number | null;
  averageMonthly: number | null;
  growthPercentage: number | null;
  surplus: number | null;
  deficit: number | null;
  reportedMonths: number;
  expectedMonths: number;
}

export interface AnalyticsRankedRegion extends AnalyticsRegionMetric {
  rank: number;
  rankingValue: number;
}

export interface AnalyticsAnomaly extends Anomaly {
  regionId: string;
  regionName: string;
  provinceId?: string;
  provinceName?: string;
}

/** Of the chosen months together. */
export interface AnalyticsKpis {
  /** Total of the reporting regions in the requested basis; null when none reported. */
  nationalTotal: number | null;
  grossTotal: number | null;
  shareTotal: number | null;
  netTotal: number | null;
  momGrowth: number | null;
  reportingCoverage: number;
  /** One report per kabupaten/kota and month. */
  reportingExpected: number;
  reportingSubmitted: number;
  /** Months without a report, by what that means: late for good, late this month, or not due yet. */
  reportsMissing: number;
  reportsDelayed: number;
  reportsPending: number;
  /** Reporting kabupaten/kota whose data is confirmed but not published yet. */
  unpublishedRegencies: number;
}

/** January up to the selected month, for the months and types that have a target. */
export interface AnalyticsYearToDate {
  from: string;
  to: string;
  totalActual: number | null;
  totalTarget: number | null;
  achievementPercentage: number | null;
}

export interface AnalyticsTrendPoint {
  period: string;
  actual: number | null;
  /** Everything from the first month of the range up to this one; no amount after the last report. */
  cumulative: { actual: number | null; target: number | null; targetedGross: number | null };
  target: number | null;
  /** Gross revenue of just what has a target; what the target should be compared with. */
  targetedGross: number | null;
  variance: number | null;
  reportedRegencies: number;
}

export interface AnalyticsTargetVsActual {
  from: string;
  to: string;
  /** Gross revenue of what has a target; `kpis.grossTotal` is the total of all. */
  totalActual: number | null;
  totalTarget: number | null;
  variance: number | null;
  achievementPercentage: number | null;
  /** Largest gross first; regions without a report last. */
  regions: AnalyticsRegionMetric[];
}

export interface AnalyticsProvinceMetric {
  provinceId?: string;
  provinceName: string;
  actual: number | null;
  grossAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  target: number | null;
  variance: number | null;
  achievementPercentage: number | null;
  /** Against the period of `comparison`; null when it cannot be compared. */
  comparison: Comparison;
  /** One per kabupaten/kota and month. */
  expectedReports: number;
  submittedReports: number;
  coveragePercentage: number;
}

export interface AnalyticsComparison extends ComparisonWindows {
  mode: ComparisonMode;
  total: Comparison;
  regions: Array<Comparison & { regionId: string; regionName: string; provinceId?: string; provinceName?: string }>;
}

export interface AnalyticsReportingCell {
  period: string;
  status: ReportingStatus;
  actual: number | null;
  hasValidationWarnings?: boolean;
  /** False while the data is confirmed but not published. */
  isPublished?: boolean;
  /** True when a note exists for this cell. */
  hasNote?: boolean;
}

export interface AnalyticsReportingRow {
  regionId: string;
  regionName: string;
  provinceName?: string;
  /** Of the range, in the requested basis. */
  total: number | null;
  months: AnalyticsReportingCell[];
}

export interface AnalyticsReportingMatrix {
  summary: { expected: number; reported: number; missing: number; delayed: number; pending: number; coveragePercentage: number };
  periods: string[];
  regions: AnalyticsReportingRow[];
}

export interface AnalyticsOverview {
  filters: { period: string; from: string; to: string; amountBasis: AnalyticsAmountBasis; provinceIds: string[]; revenueTypes: string[]; rankingCriterion: AnalyticsRankingCriterion };
  kpis: AnalyticsKpis;
  yearToDate: AnalyticsYearToDate;
  monthlyTrend: AnalyticsTrendPoint[];
  topRegions: AnalyticsRankedRegion[];
  bottomRegions: AnalyticsRankedRegion[];
  targetVsActual: AnalyticsTargetVsActual;
  crossProvinceComparison: AnalyticsProvinceMetric[];
  comparison: AnalyticsComparison;
  /** The furthest from usual first. */
  anomalies: AnalyticsAnomaly[];
}

export interface AnalyticsOverviewParams {
  period?: string;
  from?: string;
  to?: string;
  provinceIds?: string[];
  /** Empty or absent means every type. */
  revenueTypes?: string[];
  ranking?: AnalyticsRankingCriterion;
  amountBasis?: AnalyticsAmountBasis;
  /** Year on year unless asked otherwise. */
  comparison?: ComparisonMode;
}

export interface ReportingValidationFinding {
  code?: string;
  severity?: "error" | "warning" | "info";
  message: string;
}

/** One matrix cell (`GET /analytics/reporting-matrix/:regionId/:period`). */
export interface ReportingMatrixDetail {
  regionId: string;
  regionName: string;
  provinceId: string | null;
  provinceName: string | null;
  period: string;
  bpsCode?: string;
  status: ReportingStatus;
  grossAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  targetAmount: number | null;
  isPublished?: boolean;
  importMetadata?: { uploadId?: string; filename?: string; importedBy?: string; importedAt?: string } | null;
  validationFindings: ReportingValidationFinding[];
  /** Free-text note for this cell (`reporting_matrix_notes`); null when none. */
  note: ReportingMatrixNote | null;
}

export interface ReportingMatrixNote {
  note: string;
  updatedBy: string;
  updatedAt: string;
}

/** A monthly revenue target for one region and type (`GET/POST /analytics/targets`). */
export interface RevenueTarget {
  id: string;
  regionId: string;
  regionName: string;
  regionLevel: number;
  provinceId?: string;
  provinceName?: string;
  /** YYYY-MM */
  period: string;
  revenueType: string;
  target: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RevenueTargetInput {
  regionId: string;
  /** YYYY-MM */
  period: string;
  revenueType: string;
  target: number;
}

export interface RevenueTargetListParams {
  regionId?: string;
  period?: string;
  from?: string;
  to?: string;
  provinceIds?: string[];
  revenueTypes?: string[];
}
