import { Request, Response } from 'express';
import { z } from 'zod';

import { isRole } from '../middleware/auth';
import { analyticsService } from '../services/analytics-service';
import { getForecast } from '../services/forecast-service';
import { assertRegionsInScope, scopeActorFromUser } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';
import { AppError } from '../utils/app-error';
import { periodParam, revenueFilter, scopeFilter, uuidParam } from '../utils/revenue-request';
import { requestParam } from '../utils/request-param';
import { auditRequest } from '../utils/audit-request';
import {
  normalizeAnalyticsOverviewQuery,
  normalizeAnalyticsRankingQuery,
  normalizeTargetListQuery,
  reportingNoteParamsSchema,
  reportingNoteSchema,
  targetRegistrationSchema,
} from '../validators/analytics';

import type { ApprovalActor } from '../types/approval';
import type { ReportingNoteAuditContext } from '../types/analytics';

function validationError(error: z.ZodError): AppError {
  return new AppError('Permintaan analitik tidak valid', 400, error.flatten());
}

const getOverview = asyncHandler(async (req: Request, res: Response) => {
  let params;
  try {
    params = normalizeAnalyticsOverviewQuery(req.query as Record<string, unknown>);
  } catch (error) {
    if (error instanceof z.ZodError) throw validationError(error);
    throw error;
  }

  const data = await analyticsService.getOverview({ ...params, ...(await scopeFilter(req, params.provinceIds)) });
  res.json({ data });
});

const getRankings = asyncHandler(async (req: Request, res: Response) => {
  let params;
  try {
    params = normalizeAnalyticsRankingQuery(req.query as Record<string, unknown>);
  } catch (error) {
    if (error instanceof z.ZodError) throw validationError(error);
    throw error;
  }

  const data = await analyticsService.getRankings({ ...params, ...(await scopeFilter(req, params.provinceIds)) });
  res.json({ data });
});

const getReportingMatrix = asyncHandler(async (req: Request, res: Response) => {
  let params;
  try {
    params = normalizeAnalyticsRankingQuery(req.query as Record<string, unknown>);
  } catch (error) {
    if (error instanceof z.ZodError) throw validationError(error);
    throw error;
  }

  const data = await analyticsService.getReportingMatrix({ ...params, ...(await scopeFilter(req, params.provinceIds)) });
  res.json({ data });
});

const getReportingMatrixDetail = asyncHandler(async (req: Request, res: Response) => {
  const period = String(req.params.period);
  const regionId = uuidParam(req.params.regionId, 'ID wilayah tidak valid');
  let parsed;
  try {
    parsed = normalizeAnalyticsRankingQuery({ period });
  } catch (error) {
    if (error instanceof z.ZodError) throw validationError(error);
    throw error;
  }
  const data = await analyticsService.getReportingMatrixDetail(regionId, parsed.period, await revenueFilter(req, [regionId]));
  res.json({ data });
});

function noteActor(req: Request): ApprovalActor {
  if (!req.user?.sub || !isRole(req.user.role)) {
    throw new AppError('Tidak terautentikasi', 401);
  }
  return scopeActorFromUser(req.user);
}

function noteParams(req: Request): { regionId: string; period: string } {
  const parsed = reportingNoteParamsSchema.safeParse({
    regionId: requestParam(req, 'regionId'),
    period: requestParam(req, 'period'),
  });
  if (!parsed.success) {
    throw validationError(parsed.error);
  }
  return parsed.data;
}

function noteAuditContext(req: Request): ReportingNoteAuditContext {
  return {
    endpoint: req.originalUrl || req.url,
    method: req.method,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'] || undefined,
  };
}

/** Reading a province takes one of its kabupaten/kota in reach; writing about it takes all of it. */
async function assertWritable(req: Request, regionId: string): Promise<void> {
  await scopeFilter(req, [regionId]);
  await assertRegionsInScope(scopeActorFromUser(req.user), [regionId]);
}

const upsertReportingNote = asyncHandler(async (req: Request, res: Response) => {
  const actor = noteActor(req);
  const { regionId, period } = noteParams(req);
  const parsed = reportingNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    throw validationError(parsed.error);
  }

  await assertWritable(req, regionId);

  const data = await analyticsService.upsertReportingNote(
    regionId,
    period,
    parsed.data.note,
    actor.id,
    noteAuditContext(req),
  );
  res.json({ data });
});

const deleteReportingNote = asyncHandler(async (req: Request, res: Response) => {
  const actor = noteActor(req);
  const { regionId, period } = noteParams(req);

  await assertWritable(req, regionId);

  await analyticsService.deleteReportingNote(regionId, period, actor.id, noteAuditContext(req));
  res.status(204).send();
});

const registerTarget = asyncHandler(async (req: Request, res: Response) => {
  const parsed = targetRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    throw validationError(parsed.error);
  }
  await scopeFilter(req, [parsed.data.regionId]);
  const { target: data, former } = await analyticsService.registerTarget(parsed.data, scopeActorFromUser(req.user));
  await auditRequest(req, {
    event: "target.set", action: "upsert", resource: "revenue_target", resource_id: data.id, status_code: 201,
    details: { region: data.regionName, period: data.period, revenueType: data.revenueType, before: former, after: data.target },
  });
  res.status(201).json({ data });
});

const listTargets = asyncHandler(async (req: Request, res: Response) => {
  let params;
  try {
    params = normalizeTargetListQuery(req.query as Record<string, unknown>);
  } catch (error) {
    if (error instanceof z.ZodError) throw validationError(error);
    throw error;
  }

  const data = await analyticsService.listTargets({ ...params, ...(await scopeFilter(req, [...params.provinceIds, params.regionId])) });
  res.json({ data });
});

/** Where the regions will stand at the end of the year of `period`. */
const getForecastForYear = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await getForecast(periodParam(req), await revenueFilter(req)) });
});

export const analyticsController = {
  getForecast: getForecastForYear,
  getOverview,
  getRankings,
  getReportingMatrix,
  getReportingMatrixDetail,
  upsertReportingNote,
  deleteReportingNote,
  registerTarget,
  listTargets,
};
