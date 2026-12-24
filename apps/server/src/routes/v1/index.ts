import { Router } from 'express';

import { auditMiddleware } from '../../middleware/audit';

import { authRouter } from './auth';
import { regionRouter } from './regions';
import { geoRouter } from './geo';
import { uploadRouter } from './uploads';
import { reportRouter } from './reports';
import { fiscalRouter } from './fiscal';
import { rankfinRouter } from './rankfin';
import { defisitwatchRouter } from './defisitwatch';
import { auditRouter } from './audit';
import { analyticsRouter } from './analytics';
import { approvalRouter } from './approvals';
import { regionAliasRouter } from './region-aliases';
import { metaRouter } from './meta';
import { savedViewRouter } from './saved-views';
import { reportTemplateRouter } from './report-templates';
import { meRouter } from './me';
import { userRouter } from './users';
import { fiscalRuleRouter, revenueTypeRouter } from './fiscal-rules';

export const apiRouter = Router();

apiRouter.use(auditMiddleware);

apiRouter.use('/auth', authRouter);
apiRouter.use('/regions', regionRouter);
apiRouter.use('/geo', geoRouter);
apiRouter.use('/uploads', uploadRouter);
apiRouter.use('/region-aliases', regionAliasRouter);
apiRouter.use('/reports', reportRouter);
apiRouter.use('/', fiscalRouter);         // /rank and /surplus-defisit at root v1
apiRouter.use('/rankfin', rankfinRouter);
apiRouter.use('/defisitwatch', defisitwatchRouter);
apiRouter.use('/audit-logs', auditRouter);
apiRouter.use('/analytics', analyticsRouter);
apiRouter.use('/approvals', approvalRouter);
apiRouter.use('/meta', metaRouter);
apiRouter.use('/saved-views', savedViewRouter);
apiRouter.use('/report-templates', reportTemplateRouter);
apiRouter.use('/me', meRouter);
apiRouter.use('/users', userRouter);
apiRouter.use('/fiscal-rules', fiscalRuleRouter);
apiRouter.use('/revenue-types', revenueTypeRouter);
