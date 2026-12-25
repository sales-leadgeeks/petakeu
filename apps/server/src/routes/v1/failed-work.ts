import { Router } from 'express';

import { failedWorkController } from '../../controllers/failed-work-controller';
import { requireAuth, requireRole } from '../../middleware/auth';

export const failedWorkRouter = Router();

failedWorkRouter.use(requireAuth, requireRole('admin'));
failedWorkRouter.get('/', failedWorkController.list);
failedWorkRouter.post('/retry', failedWorkController.retryAll);
failedWorkRouter.post('/:kind/:id/retry', failedWorkController.retry);
failedWorkRouter.delete('/:kind/:id', failedWorkController.dismiss);
