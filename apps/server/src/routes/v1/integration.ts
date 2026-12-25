import { Router } from 'express';

import { integrationController } from '../../controllers/integration-controller';
import { requireApiKey, requirePermission } from '../../middleware/api-key';

/** `/api/integration/v1`: for other systems, which send a key instead of signing in. Only GET. */
export const integrationRouter = Router();

integrationRouter.get('/openapi.json', integrationController.openApi);
// Also for addresses that do not exist: the limits of a key replace the general one here.
integrationRouter.use(requireApiKey);
integrationRouter.get('/regions', integrationController.regions);
integrationRouter.get('/revenue-types', integrationController.revenueTypes);
integrationRouter.get('/periods', integrationController.periods);
integrationRouter.get('/revenue', requirePermission('revenue:read'), integrationController.revenue);
integrationRouter.get('/targets', requirePermission('targets:read'), integrationController.targets);
