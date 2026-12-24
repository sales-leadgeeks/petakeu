import { Router } from 'express';

import { fiscalRuleController } from '../../controllers/fiscal-rule-controller';
import { allowVisitors, requireAuth, requireRole } from '../../middleware/auth';

export const fiscalRuleRouter = Router();

fiscalRuleRouter.get('/', requireAuth, requireRole('viewer'), fiscalRuleController.list);
fiscalRuleRouter.post('/preview', requireAuth, requireRole('admin'), fiscalRuleController.preview);
fiscalRuleRouter.post('/', requireAuth, requireRole('admin'), fiscalRuleController.create);
fiscalRuleRouter.post('/:id/end', requireAuth, requireRole('admin'), fiscalRuleController.end);

export const revenueTypeRouter = Router();

// Names only; the public map offers them as a filter.
revenueTypeRouter.get('/', allowVisitors, fiscalRuleController.listRevenueTypes);
