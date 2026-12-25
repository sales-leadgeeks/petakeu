import type { Anomaly } from './anomaly';
import type { Comparison, ComparisonMode, ComparisonWindows } from './comparison';
import type { AmountBasis, RankingCriterion } from './revenue';

export type { AmountBasis, RankingCriterion } from './revenue';

export interface AnalyticsOverviewParams {
  period: string;
  from: string;
  to: string;
  provinceIds: string[];
  /** Empty means every type. */
  revenueTypes: string[];
  amountBasis: AmountBasis;
  /** Year on year unless asked otherwise. */
  comparison?: ComparisonMode;
  rankingCriterion: RankingCriterion;
  /** Set by the server for visitors who may only see published data. */
  publishedOnly?: boolean;
  /** The only regions the caller may see; set by the server. */
  scope?: readonly string[];
}

export interface TargetListParams {
  regionId?: string;
  period?: string;
  from?: string;
  to?: string;
  provinceIds: string[];
  /** Empty means every type. */
  revenueTypes: string[];
  /** The only regions the caller may see; set by the server. */
  scope?: readonly string[];
}

export interface RevenueTargetInput {
  regionId: string;
  period: string;
  revenueType: string;
  target: number;
}

export interface RevenueTarget {
  id: string;
  regionId: string;
  regionName: string;
  regionLevel: number;
  provinceId?: string;
  provinceName?: string;
  period: string;
  revenueType: string;
  target: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Figures of one kabupaten/kota. Null means "cannot be known": the region did
 * not report, has no target, or has no earlier figure. It never means zero.
 */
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

export interface AnalyticsProvinceComparison {
  provinceId?: string;
  provinceName: string;
  actual: number | null;
  /** Gross, regional share (potongan Pemda) and net amounts of the range, independent of `amountBasis`. */
  grossAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  target: number | null;
  variance: number | null;
  achievementPercentage: number | null;
  /** Of the last month, against the period of the overview's `comparison`. */
  comparison: Comparison;
  /** One per kabupaten/kota and month. */
  expectedReports: number;
  submittedReports: number;
  coveragePercentage: number;
}

export interface AnalyticsMonthlyTrendPoint {
  period: string;
  actual: number | null;
  /** Everything from the first month of the range up to this one. */
  cumulative: { actual: number | null; target: number | null; targetedGross: number | null };
  target: number | null;
  /** Gross revenue of just what has a target; what the target should be compared with. */
  targetedGross: number | null;
  variance: number | null;
  reportedRegencies: number;
}

export type ReportingMatrixStatus = 'reported' | 'missing' | 'delayed' | 'pending';

export interface ReportingMatrixCell {
  period: string;
  status: ReportingMatrixStatus;
  actual: number | null;
  target?: number | null;
  grossAmount?: number | null;
  shareAmount?: number | null;
  netAmount?: number | null;
  hasValidationWarnings?: boolean;
  /** False while the data is confirmed but not published. */
  isPublished?: boolean;
  /** True when a reporting-matrix note exists for this region/month. Additive field. */
  hasNote?: boolean;
}

export interface ReportingMatrixRegion {
  regionId: string;
  regionName: string;
  provinceId?: string;
  provinceName?: string;
  /** Of the range, in the requested basis. */
  total: number | null;
  months: ReportingMatrixCell[];
}

export interface ReportingMatrixSummary {
  expected: number;
  reported: number;
  missing: number;
  delayed: number;
  pending: number;
  coveragePercentage: number;
}

export interface ReportingMatrix {
  periods: string[];
  regions: ReportingMatrixRegion[];
  summary: ReportingMatrixSummary;
}

export interface ValidationFinding {
  code?: string;
  severity?: 'error' | 'warning' | 'info' | string;
  message: string;
  column?: string;
  row?: number;
}

export interface ReportingImportMetadata {
  uploadId?: string;
  filename?: string;
  importedBy?: string;
  importedAt?: string;
}

export interface ReportingMatrixDetail {
  regionId: string;
  regionName: string;
  bpsCode?: string;
  provinceId?: string;
  provinceName?: string;
  period: string;
  status: ReportingMatrixStatus;
  grossAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  /** False while the data is confirmed but not published. */
  isPublished?: boolean;
  targetAmount: number | null;
  importMetadata?: ReportingImportMetadata | null;
  validationFindings: ValidationFinding[];
  note: ReportingMatrixNote | null;
}

export interface ReportingMatrixNote {
  note: string;
  updatedBy: string;
  updatedAt: string;
}

/** Request context recorded in the audit log for note writes. */
export interface ReportingNoteAuditContext {
  endpoint: string;
  method: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface AnalyticsRankingParams {
  period?: string;
  from: string;
  to: string;
  provinceIds: string[];
  /** Empty means every type. */
  revenueTypes: string[];
  amountBasis: AmountBasis;
  rankingCriterion: RankingCriterion;
  publishedOnly?: boolean;
  /** The only regions the caller may see; set by the server. */
  scope?: readonly string[];
  limit: number;
}

export interface AnalyticsRankingsResponse {
  filters: AnalyticsRankingParams;
  rankings: AnalyticsRankedRegion[];
  /** Regions left out because the criterion cannot be computed for them. */
  unranked: number;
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

/** January up to the selected month, for the months and types that have a target. */
export interface AnalyticsYearToDate {
  from: string;
  to: string;
  totalActual: number | null;
  totalTarget: number | null;
  achievementPercentage: number | null;
}

export interface AnalyticsComparison extends ComparisonWindows {
  mode: ComparisonMode;
  total: Comparison;
  regions: Array<Comparison & { regionId: string; regionName: string; provinceId?: string; provinceName?: string }>;
}

export interface AnalyticsOverviewKpis {
  /** Total of the reporting regions in the requested basis; null when none reported. */
  nationalTotal: number | null;
  grossTotal: number | null;
  shareTotal: number | null;
  netTotal: number | null;
  momGrowth: number | null;
  reportingCoverage: number;
  /** One report per regency/city in scope and month of the range (denominator of `reportingCoverage`). */
  reportingExpected: number;
  /** How many of them arrived. */
  reportingSubmitted: number;
  /** Months without a report, by what that means: late for good, late this month, or not due yet. */
  reportsMissing: number;
  reportsDelayed: number;
  reportsPending: number;
  /** Reporting regencies/cities whose data is confirmed but not published yet. */
  unpublishedRegencies: number;
}

export interface AnalyticsOverview {
  filters: AnalyticsOverviewParams;
  kpis: AnalyticsOverviewKpis;
  yearToDate: AnalyticsYearToDate;
  monthlyTrend: AnalyticsMonthlyTrendPoint[];
  topRegions: AnalyticsRankedRegion[];
  bottomRegions: AnalyticsRankedRegion[];
  targetVsActual: AnalyticsTargetVsActual;
  crossProvinceComparison: AnalyticsProvinceComparison[];
  comparison: AnalyticsComparison;
  /** Amounts of the period that are far from usual, the furthest first. */
  anomalies: AnalyticsAnomaly[];
}
