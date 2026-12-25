import { Router } from 'express';

import { reportScheduleController } from '../../controllers/report-schedule-controller';
import { requireAuth, requireRole } from '../../middleware/auth';
import { exportLimit } from '../../middleware/rate-limit';

export const reportScheduleRouter = Router();

// Operators see their own schedules, administrators everyone's.
reportScheduleRouter.get('/', requireAuth, requireRole('operator'), reportScheduleController.list);
reportScheduleRouter.post('/', requireAuth, requireRole('operator'), reportScheduleController.create);
reportScheduleRouter.put('/:id', requireAuth, requireRole('operator'), reportScheduleController.update);
reportScheduleRouter.delete('/:id', requireAuth, requireRole('operator'), reportScheduleController.remove);
reportScheduleRouter.post('/:id/run', requireAuth, requireRole('operator'), exportLimit, reportScheduleController.run);
