import { Router } from 'express';

import { requireAuth, requireRole } from '../../middleware/auth';
import { savedViewController } from '../../controllers/saved-view-controller';

export const savedViewRouter = Router();

savedViewRouter.use(requireAuth, requireRole('viewer'));
savedViewRouter.get('/', savedViewController.list);
savedViewRouter.post('/', savedViewController.create);
savedViewRouter.patch('/:id', savedViewController.update);
savedViewRouter.delete('/:id', savedViewController.remove);
