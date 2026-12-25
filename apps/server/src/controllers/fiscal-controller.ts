import { Request, Response } from 'express';

import { isPublicRole } from '../middleware/auth';
import { fiscalService } from '../services/fiscal-service';
import { asyncHandler } from '../utils/async-handler';
import { periodParam, revenueFilter } from '../utils/revenue-request';

// GET /rank?period=YYYY-MM&top=20&revenueTypes=pkb,bbnkb
const getRanking = asyncHandler(async (req: Request, res: Response) => {
  const top = Math.min(100, Math.max(1, Math.trunc(Number(req.query.top ?? 20)) || 20));
  // Cached payload is role-agnostic; redaction happens per request after the read.
  const data = await fiscalService.getRanking(periodParam(req), top, await revenueFilter(req));
  res.json({ data: isPublicRole(req) ? fiscalService.redactRankingForPublic(data) : data });
});

// GET /surplus-defisit?periode=YYYY-MM
const getSurplusDeficit = asyncHandler(async (req: Request, res: Response) => {
  const data = await fiscalService.getSurplusDeficit(periodParam(req, 'periode'), await revenueFilter(req));
  res.json({ data: isPublicRole(req) ? fiscalService.redactSurplusDeficitForPublic(data) : data });
});

export const fiscalController = {
  getRanking,
  getSurplusDeficit,
};
