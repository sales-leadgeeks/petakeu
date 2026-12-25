import { Router } from 'express';

import { apiKeyController } from '../../controllers/api-key-controller';
import { webhookController } from '../../controllers/webhook-controller';
import { requireAuth, requireRole } from '../../middleware/auth';

const adminOnly = [requireAuth, requireRole('admin')];

/** What other systems may read, and where they are told. Managed by administrators in the app. */
export const apiKeyRouter = Router();

apiKeyRouter.get('/', adminOnly, apiKeyController.list);
apiKeyRouter.post('/', adminOnly, apiKeyController.create);
apiKeyRouter.delete('/:id', adminOnly, apiKeyController.revoke);

export const webhookRouter = Router();

webhookRouter.get('/', adminOnly, webhookController.list);
webhookRouter.post('/', adminOnly, webhookController.create);
webhookRouter.delete('/:id', adminOnly, webhookController.remove);
webhookRouter.post('/:id/ping', adminOnly, webhookController.ping);
