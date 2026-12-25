import { Router } from 'express';

import { requireAuth, requireRole } from '../../middleware/auth';
import { reportTemplateController } from '../../controllers/report-template-controller';

export const reportTemplateRouter = Router();

// Shared library: operators may read, only admins (the Report Builder is admin-only) may write.
reportTemplateRouter.get('/', requireAuth, requireRole('operator'), reportTemplateController.list);
reportTemplateRouter.get('/preview-data', requireAuth, requireRole('operator'), reportTemplateController.previewData);
reportTemplateRouter.get('/:id', requireAuth, requireRole('operator'), reportTemplateController.get);
reportTemplateRouter.post('/', requireAuth, requireRole('admin'), reportTemplateController.create);
reportTemplateRouter.put('/:id', requireAuth, requireRole('admin'), reportTemplateController.update);
reportTemplateRouter.delete('/:id', requireAuth, requireRole('admin'), reportTemplateController.remove);
