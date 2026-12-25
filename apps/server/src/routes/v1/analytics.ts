import { Router } from 'express';

import { requireAuth, requireRole } from '../../middleware/auth';
import { analyticsController } from '../../controllers/analytics-controller';

export const analyticsRouter = Router();

analyticsRouter.get('/overview', requireAuth, requireRole('viewer'), analyticsController.getOverview);
analyticsRouter.get('/forecast', requireAuth, requireRole('viewer'), analyticsController.getForecast);
analyticsRouter.get('/rankings', requireAuth, requireRole('viewer'), analyticsController.getRankings);
analyticsRouter.get('/reporting-matrix', requireAuth, requireRole('viewer'), analyticsController.getReportingMatrix);
analyticsRouter.get('/reporting-matrix/:regionId/:period', requireAuth, requireRole('viewer'), analyticsController.getReportingMatrixDetail);
analyticsRouter.put('/reporting-matrix/:regionId/:period/note', requireAuth, requireRole('operator'), analyticsController.upsertReportingNote);
analyticsRouter.delete('/reporting-matrix/:regionId/:period/note', requireAuth, requireRole('operator'), analyticsController.deleteReportingNote);
analyticsRouter.get('/targets', requireAuth, requireRole('viewer'), analyticsController.listTargets);
// Public at once, without approval. Those that operators have go the way of every uploaded figure.
analyticsRouter.post('/targets', requireAuth, requireRole('admin'), analyticsController.registerTarget);
