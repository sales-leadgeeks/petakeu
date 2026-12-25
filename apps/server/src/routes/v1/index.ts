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
import { alertRouter } from './alerts';
import { notificationRouter } from './notifications';
import { reportScheduleRouter } from './report-schedules';
import { failedWorkRouter } from './failed-work';
import { printRouter } from './print';
import { apiKeyRouter, webhookRouter } from './api-keys';
import { integrationRouter } from './integration';
import { clientErrorRouter } from './client-errors';

export const apiRouter = Router();

apiRouter.use(auditMiddleware);

/** Exported for the test that visits every route with every role. */
export const API_ROUTERS: ReadonlyArray<readonly [string, Router]> = [
  ['/auth', authRouter],
  ['/regions', regionRouter],
  ['/geo', geoRouter],
  ['/uploads', uploadRouter],
  ['/region-aliases', regionAliasRouter],
  ['/reports', reportRouter],
  ['/', fiscalRouter], // /rank and /surplus-defisit
  ['/rankfin', rankfinRouter],
  ['/defisitwatch', defisitwatchRouter],
  ['/audit-logs', auditRouter],
  ['/analytics', analyticsRouter],
  ['/approvals', approvalRouter],
  ['/meta', metaRouter],
  ['/saved-views', savedViewRouter],
  ['/report-templates', reportTemplateRouter],
  ['/me', meRouter],
  ['/users', userRouter],
  ['/fiscal-rules', fiscalRuleRouter],
  ['/alerts', alertRouter],
  ['/notifications', notificationRouter],
  ['/report-schedules', reportScheduleRouter],
  ['/failed-work', failedWorkRouter],
  ['/print', printRouter],
  ['/revenue-types', revenueTypeRouter],
  ['/api-keys', apiKeyRouter],
  ['/webhooks', webhookRouter],
  ['/client-errors', clientErrorRouter],
];

for (const [path, router] of API_ROUTERS) apiRouter.use(path, router);

// Other systems have keys, not roles.
apiRouter.use('/integration/v1', integrationRouter);
