import { pipeline } from "node:stream/promises";

import { Request, Response } from "express";

import { hasMinimumRole } from "../middleware/auth";
import { openReportFile } from "../services/report-file-service";
import { reportService } from "../services/report-service";
import { getReportTemplate } from "../services/report-template-service";
import { logAudit } from "../services/audit-service";
import { resolveRequestScope } from "../services/scope-service";
import { asyncHandler } from "../utils/async-handler";
import { AppError } from "../utils/app-error";
import { auditRequest } from "../utils/audit-request";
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

  // Templates carry the letterhead and signature of the agency.
  if (parseResult.data.templateId) {
    if (!hasMinimumRole(req.user?.role, "operator")) throw new AppError("Templat laporan hanya untuk operator dan admin", 403);
    await getReportTemplate(parseResult.data.templateId);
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

const repeatReport = asyncHandler(async (req: Request, res: Response) => {
  const job = await reportService.repeatReport(requestParam(req, "id"), reportActor(req), await resolveRequestScope(req));
  if (!job) throw new AppError("Laporan tidak ditemukan", 404);
  reportsTotal.inc({ format: job.format, status: "queued" });
  await auditRequest(req, { event: "report.requested", action: "export", resource: "report", resource_id: job.jobId, status_code: 201, details: { repeats: requestParam(req, "id") } });
  res.status(201).json({ data: job });
});

/** The file, through the API: storage itself is never reachable from outside. */
const downloadReport = asyncHandler(async (req: Request, res: Response) => {
  const job = await reportService.getReport(requestParam(req, "id"), reportActor(req), await resolveRequestScope(req));
  const file = job?.fileAvailable ? await openReportFile(job.jobId) : null;
  if (!file) throw new AppError(job ? "Berkas laporan sudah tidak tersedia. Buat ulang laporannya" : "Laporan tidak ditemukan", 404);
  await auditRequest(req, { event: "report.downloaded", action: "download", resource: "report", resource_id: job!.jobId });
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Length", String(file.size));
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  // The connection ends early when either side fails, so the browser never takes half a file for a whole one.
  await pipeline(file.stream, res).catch((err: unknown) => logger.warn({ err, jobId: job!.jobId }, "Report download interrupted"));
});

export const reportController = {
  enqueueReport,
  repeatReport,
  listReports,
  getReportById,
  downloadReport
};
