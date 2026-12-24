import { formatPeriod } from "../analytics/analytics-utils";
import { REPORT_STATUS_LABELS, type ReportDisplayStatus } from "../../lib/labels";

import type { ReportJob, ReportRankingCriterion, ReportRequest, ReportType } from "../../types/report";

export type ReportJobDisplayStatus = ReportDisplayStatus;

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  full: "Lengkap",
  "executive-summary": "Ringkasan eksekutif",
  rankings: "Peringkat",
  "monthly-breakdown": "Rincian bulanan",
  "target-achievement": "Pencapaian target",
  "missing-data": "Wilayah belum lapor"
};

export { REPORT_STATUS_LABELS };

export function isReportExpired(job: ReportJob, now = Date.now()): boolean {
  if (!job.expiresAt) return false;
  const expiresAt = new Date(job.expiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt < now;
}

export function reportDisplayStatus(job: ReportJob, now = Date.now()): ReportJobDisplayStatus {
  return job.status === "completed" && isReportExpired(job, now) ? "expired" : job.status;
}

export function reportPeriodLabel(job: Pick<ReportJob, "period" | "periodFrom" | "periodTo">): string {
  const from = job.periodFrom ?? job.period;
  const to = job.periodTo ?? job.period;
  return from && to && from !== to ? `${formatPeriod(from)} – ${formatPeriod(to)}` : formatPeriod(to ?? from);
}

const RANKING_FROM_SERVER: Record<string, ReportRankingCriterion> = {
  average_monthly: "monthly_average",
  monthly_average: "monthly_average",
  total: "total",
  target_achievement: "target_achievement",
  growth: "growth",
  surplus: "surplus",
  deficit: "deficit"
};

/** Rebuild a request equivalent to the one that created `job` (used by "Buat ulang"). */
export function reportRequestFromJob(job: ReportJob): ReportRequest {
  const to = job.periodTo ?? job.period;
  return {
    period: to,
    from: job.periodFrom ?? job.period,
    to,
    regionIds: [...job.regionIds],
    provinceIds: job.provinceIds?.length ? [...job.provinceIds] : undefined,
    format: job.format,
    reportType: job.reportType,
    revenueTypes: job.revenueTypes?.length ? [...job.revenueTypes] : undefined,
    ranking: job.rankingCriterion ? RANKING_FROM_SERVER[job.rankingCriterion] : undefined,
    amountBasis: job.amountBasis
  };
}
