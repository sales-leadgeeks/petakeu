import { Router } from 'express';

import { getPrintableReport } from '../../services/report-content-service';
import { asyncHandler } from '../../utils/async-handler';

export const printRouter = Router();

/** For the browser that turns a report into a PDF. Its token opens this one report, while it is being made. */
printRouter.get('/report', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: await getPrintableReport(req.headers.authorization?.replace(/^Bearer /, '') ?? '') });
}));
