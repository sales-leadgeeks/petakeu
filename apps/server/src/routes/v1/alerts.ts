import { Router } from 'express';

import { alertController } from '../../controllers/alert-controller';
import { requireAuth, requireRole } from '../../middleware/auth';

export const alertRouter = Router();

alertRouter.get('/', requireAuth, requireRole('viewer'), alertController.list);
alertRouter.post('/read', requireAuth, requireRole('viewer'), alertController.read);
alertRouter.get('/:id/assignees', requireAuth, requireRole('operator'), alertController.assignees);
alertRouter.post('/:id/acknowledge', requireAuth, requireRole('operator'), alertController.acknowledge);
alertRouter.post('/:id/reopen', requireAuth, requireRole('operator'), alertController.reopen);
alertRouter.post('/:id/assign', requireAuth, requireRole('operator'), alertController.assign);
