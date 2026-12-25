import { describe, expect, it } from "vitest";

import { ACTIVE_REPORT_POLL_MS, reportJobsRefetchInterval } from "../useReportJobs";

import type { ReportJob, ReportStatus } from "../../types/report";

function job(status: ReportStatus): ReportJob {
  return {
    jobId: `job-${status}`,
    period: "2026-07",
    regionIds: ["r1"],
    format: "pdf",
    status,
    fileAvailable: false,
    requestedAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
}

describe("reportJobsRefetchInterval", () => {
  it("polls every 4 s while a job is queued or processing", () => {
    expect(ACTIVE_REPORT_POLL_MS).toBe(4000);
    expect(reportJobsRefetchInterval([job("completed"), job("queued")])).toBe(4000);
    expect(reportJobsRefetchInterval([job("processing")])).toBe(4000);
  });

  it("stops polling when no job is active", () => {
    expect(reportJobsRefetchInterval([job("completed"), job("failed")])).toBe(false);
    expect(reportJobsRefetchInterval([])).toBe(false);
    expect(reportJobsRefetchInterval(undefined)).toBe(false);
  });
});
