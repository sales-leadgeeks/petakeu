import { Router } from 'express';

import { asyncHandler } from '../../utils/async-handler';
import { periodParam, revenueFilter } from '../../utils/revenue-request';
import { allowVisitors, isPublicRole } from '../../middleware/auth';
import { rankfinService } from '../../services/rankfin-service';

export const rankfinRouter = Router();

// GET /rankfin/league?periode=YYYY-MM
rankfinRouter.get('/league', allowVisitors, asyncHandler(async (req, res) => {
  const data = await rankfinService.getLeague(periodParam(req, 'periode'), await revenueFilter(req));
  // The score is a share of the largest amount: whoever knows one amount would know them all.
  res.json({ data: isPublicRole(req) ? data.map(({ score: _score, ...item }) => item) : data });
}));
