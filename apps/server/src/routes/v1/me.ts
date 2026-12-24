import { Router } from 'express';

import { requireAuth } from '../../middleware/auth';
import { authController } from '../../controllers/auth-controller';
import { scopeController } from '../../controllers/scope-controller';

export const meRouter = Router();

// Any authenticated role may read its own identity and region scope.
meRouter.get('/', requireAuth, scopeController.getMe);
meRouter.patch('/', requireAuth, authController.rename);
