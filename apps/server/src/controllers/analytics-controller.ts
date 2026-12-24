import { Request, Response } from 'express';
import { z } from 'zod';

import { isRole } from '../middleware/auth';
import { analyticsService } from '../services/analytics-service';
import { assertRegionsInScope, scopeActorFromUser } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';
import { AppError } from '../utils/app-error';
import { revenueFilter } from '../utils/revenue-request';
import { requestParam } from '../utils/request-param';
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

  const data = await analyticsService.getOverview(params);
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

  const data = await analyticsService.getRankings(params);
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

  const data = await analyticsService.getReportingMatrix(params);
  res.json({ data });
});

const getReportingMatrixDetail = asyncHandler(async (req: Request, res: Response) => {
  const period = String(req.params.period);
  const regionId = String(req.params.regionId);
  let parsed;
  try {
    parsed = normalizeAnalyticsRankingQuery({ period });
  } catch (error) {
    if (error instanceof z.ZodError) throw validationError(error);
    throw error;
  }
  const data = await analyticsService.getReportingMatrixDetail(regionId, parsed.period, revenueFilter(req));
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
  const rawIp = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
  return {
    endpoint: req.originalUrl || req.url,
    method: req.method,
    ipAddress: rawIp || req.socket?.remoteAddress || req.ip || undefined,
    userAgent: req.headers['user-agent'] || undefined,
  };
}

const upsertReportingNote = asyncHandler(async (req: Request, res: Response) => {
  const actor = noteActor(req);
  const { regionId, period } = noteParams(req);
  const parsed = reportingNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    throw validationError(parsed.error);
  }

  await assertRegionsInScope(actor, [regionId]);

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

  await assertRegionsInScope(actor, [regionId]);

  await analyticsService.deleteReportingNote(regionId, period, actor.id, noteAuditContext(req));
  res.status(204).send();
});

const registerTarget = asyncHandler(async (req: Request, res: Response) => {
  const parsed = targetRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    throw validationError(parsed.error);
  }
  const data = await analyticsService.registerTarget(parsed.data, scopeActorFromUser(req.user));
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

  const data = await analyticsService.listTargets(params);
  res.json({ data });
});

export const analyticsController = {
  getOverview,
  getRankings,
  getReportingMatrix,
  getReportingMatrixDetail,
  upsertReportingNote,
  deleteReportingNote,
  registerTarget,
  listTargets,
};
