import { Router } from 'express';

import { asyncHandler } from '../../utils/async-handler';
import { allowVisitors, requireAuth, requireRole } from '../../middleware/auth';
import { defisitwatchService } from '../../services/defisitwatch-service';
import { requestParam } from '../../utils/request-param';
import { AppError } from '../../utils/app-error';
import { periodParam, revenueFilter, scopeFilter, uuidParam } from '../../utils/revenue-request';

export const defisitwatchRouter = Router();

// GET /defisitwatch/watchlist?periode=YYYY-MM
defisitwatchRouter.get('/watchlist', allowVisitors, asyncHandler(async (req, res) => {
  const data = await defisitwatchService.getWatchlist(periodParam(req, 'periode'), await revenueFilter(req));
  res.json({ data });
}));

// GET /defisitwatch/daerah/:id/penjelasan
defisitwatchRouter.get('/daerah/:id/penjelasan', requireAuth, requireRole('viewer'), asyncHandler(async (req, res) => {
  const regionId = uuidParam(requestParam(req, 'id'), 'ID wilayah tidak valid');
  const data = await defisitwatchService.getRegionDetail(regionId, periodParam(req, 'periode'), await revenueFilter(req, [regionId]));
  res.json({ data });
}));

