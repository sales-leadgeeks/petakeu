export type ReportStatus = "queued" | "processing" | "completed" | "failed";

export type ReportAmountBasis = "gross" | "share" | "net";
export type ReportRankingCriterion = "total" | "monthly_average" | "target_achievement" | "growth" | "surplus" | "deficit";

export type ReportType = "full" | "executive-summary" | "rankings" | "monthly-breakdown" | "target-achievement" | "missing-data";

export interface ReportRequest {
  period: string;
  from?: string;
  to?: string;
  regionIds: string[];
  format: "pdf" | "excel";
  reportType?: ReportType;
  provinceIds?: string[];
  /** Empty or absent means every type. */
  revenueTypes?: string[];
  ranking?: ReportRankingCriterion;
  amountBasis?: ReportAmountBasis;
  /** Decides the contents instead of `reportType`. */
  templateId?: string;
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
  /** Whether the file can still be downloaded. */
  fileAvailable: boolean;
  /** Made by this schedule. */
  scheduleId?: string;
  scheduleName?: string;
  /** Made with this template. */
  templateName?: string;
  requestedAt: string;
  updatedAt: string;
  expiresAt?: string;
  errorMessage?: string;
  summary?: ReportSummary | null;
  /** Id of the account; absent on legacy jobs. */
  requestedBy?: string;
  periodFrom?: string;
  periodTo?: string;
  provinceIds?: string[];
  revenueTypes?: string[];
  /** Server value (e.g. `average_monthly`). */
  rankingCriterion?: string;
  amountBasis?: ReportAmountBasis;
  reportType?: ReportType;
}

export interface ReportJobListParams {
  status?: ReportStatus;
  limit?: number;
}
