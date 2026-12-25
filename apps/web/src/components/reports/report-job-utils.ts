import { formatPeriod } from "../analytics/analytics-utils";
import { REPORT_STATUS_LABELS, type ReportDisplayStatus } from "../../lib/labels";

import type { ReportJob, ReportType } from "../../types/report";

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

/** Finished reports lose their file after a month; they can be made again. */
export function reportDisplayStatus(job: ReportJob): ReportJobDisplayStatus {
  return job.status === "completed" && !job.fileAvailable ? "expired" : job.status;
}

export function reportPeriodLabel(job: Pick<ReportJob, "period" | "periodFrom" | "periodTo">): string {
  const from = job.periodFrom ?? job.period;
  const to = job.periodTo ?? job.period;
  return from && to && from !== to ? `${formatPeriod(from)} – ${formatPeriod(to)}` : formatPeriod(to ?? from);
}
