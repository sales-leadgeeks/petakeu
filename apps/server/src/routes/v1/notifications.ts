import { Router } from 'express';

import { notificationController } from '../../controllers/notification-controller';
import { requireAuth, requireRole } from '../../middleware/auth';

export const notificationRouter = Router();

// Everyone reads and changes only their own.
notificationRouter.use(requireAuth, requireRole('viewer'));
notificationRouter.get('/', notificationController.list);
notificationRouter.get('/summary', notificationController.summary);
notificationRouter.post('/read', notificationController.read);
notificationRouter.get('/preferences', notificationController.preferences);
notificationRouter.put('/preferences/:kind', notificationController.updatePreference);
