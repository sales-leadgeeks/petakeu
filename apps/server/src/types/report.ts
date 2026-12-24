import type { AmountBasis, RankingCriterion } from "./revenue";

export type ReportStatus = "queued" | "processing" | "completed" | "failed";
export type ReportAmountBasis = AmountBasis;
export type ReportRankingCriterion = RankingCriterion;
export type ReportType =
  | "full"
  | "executive-summary"
  | "rankings"
  | "monthly-breakdown"
  | "target-achievement"
  | "missing-data";

export interface ReportLogo {
  /** A bounded data URI for a PNG or JPEG logo. */
  dataUri: string;
}

export interface ReportBranding {
  organizationName?: string;
  header?: string;
  footer?: string;
  signatureText?: string;
  logo?: ReportLogo;
}

export interface ReportRequest {
  period: string;
  regionIds: string[];
  format: "pdf" | "excel";
  branding?: ReportBranding;
  periodFrom?: string;
  periodTo?: string;
  provinceIds?: string[];
  /** Empty means every type. */
  revenueTypes?: string[];
  rankingCriterion?: ReportRankingCriterion;
  amountBasis?: ReportAmountBasis;
  reportType?: ReportType;
}

export interface ReportJobData {
  jobId: string;
  period: string;
  regionIds: string[];
  format: "pdf" | "excel";
  branding?: ReportBranding;
  periodFrom?: string;
  periodTo?: string;
  provinceIds?: string[];
  /** Empty means every type. */
  revenueTypes?: string[];
  rankingCriterion?: ReportRankingCriterion;
  amountBasis?: ReportAmountBasis;
  reportType?: ReportType;
}

/** The authenticated caller a report query is evaluated for. */
export interface ReportActor {
  sub: string;
  role?: string;
}

export interface ReportListOptions {
  status?: ReportStatus;
  limit?: number;
}

/** Key figures kept with the job, equal to those in the file. Null means nothing was reported. */
export interface ReportSummary {
  gross: number | null;
  share: number | null;
  net: number | null;
  target: number | null;
  achievementPercentage: number | null;
  regions: number;
  missingData: { expected: number; reported: number; missing: number };
}

export interface ReportJob {
  jobId: string;
  period: string;
  regionIds: string[];
  format: "pdf" | "excel";
  status: ReportStatus;
  downloadUrl?: string | null;
  requestedAt: string;
  updatedAt: string;
  expiresAt?: string;
  errorMessage?: string;
  /** JWT `sub` of the requester, `system:scheduler` for scheduled jobs, absent for legacy rows. */
  requestedBy?: string;
  summary?: ReportSummary | null;
  periodFrom?: string;
  periodTo?: string;
  provinceIds?: string[];
  /** Empty means every type. */
  revenueTypes?: string[];
  rankingCriterion?: ReportRankingCriterion;
  amountBasis?: ReportAmountBasis;
  reportType?: ReportType;
}
