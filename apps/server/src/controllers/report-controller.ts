import { Request, Response } from "express";

import { reportService } from "../services/report-service";
import { logAudit } from "../services/audit-service";
import { resolveRequestScope } from "../services/scope-service";
import { asyncHandler } from "../utils/async-handler";
import { AppError } from "../utils/app-error";
import { reportRequestSchema } from "../validators/report";
import { logger } from "../utils/logger";
import { reportsTotal } from "../utils/metrics";
import { requestParam } from "../utils/request-param";
import { scopeFilter } from "../utils/revenue-request";

import type { ReportActor, ReportStatus } from "../types/report";

const REPORT_STATUS_FILTERS: readonly ReportStatus[] = ["queued", "processing", "completed", "failed"];

function reportActor(req: Request): ReportActor {
  if (!req.user?.sub) {
    throw new AppError("Tidak terautentikasi", 401);
  }
  return { sub: req.user.sub, role: req.user.role };
}

function parseStatusFilter(value: unknown): ReportStatus | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value === "string" && (REPORT_STATUS_FILTERS as readonly string[]).includes(value)) {
    return value as ReportStatus;
  }
  throw new AppError("Filter status laporan tidak valid", 400);
}

function parseLimit(value: unknown): number | undefined {
  if (value === undefined || value === "") return undefined;
  const parsed = typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new AppError("Batas daftar laporan tidak valid", 400);
  }
  return parsed;
}

const enqueueReport = asyncHandler(async (req: Request, res: Response) => {
  const parseResult = reportRequestSchema.safeParse(req.body);
  if (!parseResult.success) {
    throw new AppError("Data permintaan laporan tidak valid", 400, parseResult.error.flatten());
  }

  await scopeFilter(req, [...(parseResult.data.regionIds ?? []), ...(parseResult.data.provinceIds ?? [])]);
  const job = await reportService.enqueueReport(parseResult.data, reportActor(req));
  reportsTotal.inc({ format: parseResult.data.format, status: 'queued' });
  logger.info({
    jobId: job.jobId,
    period: parseResult.data.period,
    format: parseResult.data.format,
    regionCount: parseResult.data.regionIds?.length,
    branded: Boolean(parseResult.data.branding),
  }, 'Report queued');

  logAudit({
    event: 'report.requested',
    action: 'export',
    endpoint: req.originalUrl || '/api/v1/reports/export',
    method: 'POST',
    user_id: req.user?.sub,
    resource: 'report',
    resource_id: job.jobId,
    status_code: 201,
    ip_address: req.ip,
    user_agent: req.headers['user-agent'] || '',
    details: {
      period: parseResult.data.period,
      format: parseResult.data.format,
      regionIds: parseResult.data.regionIds,
      branded: Boolean(parseResult.data.branding),
    },
  }).catch(() => {});

  res.status(201).json({ data: job });
});

const listReports = asyncHandler(async (req: Request, res: Response) => {
  const jobs = await reportService.listReports(reportActor(req), await resolveRequestScope(req), {
    status: parseStatusFilter(req.query.status),
    limit: parseLimit(req.query.limit),
  });
  res.json({ data: jobs });
});

const getReportById = asyncHandler(async (req: Request, res: Response) => {
  const id = requestParam(req, "id");
  const job = await reportService.getReport(id, reportActor(req), await resolveRequestScope(req));
  if (!job) {
    throw new AppError("Laporan tidak ditemukan", 404);
  }

  res.json({ data: job });
});

export const reportController = {
  enqueueReport,
  listReports,
  getReportById
};
