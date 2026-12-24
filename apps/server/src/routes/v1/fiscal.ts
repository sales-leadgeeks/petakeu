import { Router } from 'express';

import { allowVisitors } from '../../middleware/auth';
import { fiscalController } from '../../controllers/fiscal-controller';

export const fiscalRouter = Router();

// GET /rank?period=YYYY-MM&top=20&revenueTypes=pkb
fiscalRouter.get('/rank', allowVisitors, fiscalController.getRanking);

// GET /surplus-defisit?periode=YYYY-MM
fiscalRouter.get('/surplus-defisit', allowVisitors, fiscalController.getSurplusDeficit);
