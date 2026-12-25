import { Router } from 'express';

import { metaController } from '../../controllers/meta-controller';
import { allowVisitors, requireAuth, requireRole } from '../../middleware/auth';

export const metaRouter = Router();

metaRouter.get('/freshness', allowVisitors, metaController.getFreshness);

metaRouter.get('/health', requireAuth, requireRole('viewer'), metaController.getHealth);
