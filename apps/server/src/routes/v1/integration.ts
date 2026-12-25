import { Router } from 'express';

import { integrationController } from '../../controllers/integration-controller';
import { requireApiKey, requirePermission } from '../../middleware/api-key';

/** `/api/integration/v1`: for other systems, which send a key instead of signing in. Only GET. */
export const integrationRouter = Router();

integrationRouter.get('/openapi.json', integrationController.openApi);
integrationRouter.get('/regions', requireApiKey, integrationController.regions);
integrationRouter.get('/revenue-types', requireApiKey, integrationController.revenueTypes);
integrationRouter.get('/periods', requireApiKey, integrationController.periods);
integrationRouter.get('/revenue', requireApiKey, requirePermission('revenue:read'), integrationController.revenue);
integrationRouter.get('/targets', requireApiKey, requirePermission('targets:read'), integrationController.targets);
