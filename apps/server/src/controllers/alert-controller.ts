import { z } from 'zod';

import { acknowledgeAlert, assignAlert, listAlerts, listAssignees, markAlertsRead, reopenAlert } from '../services/alert-inbox-service';
import { resolveRequestScope, scopeActor } from '../services/scope-service';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { PERIOD_PATTERN } from '../utils/period';

import { readSchema } from './notification-controller';

import type { Request } from 'express';
import type { Alert } from '../types/alert';

const listSchema = z.object({
  status: z.enum(['open', 'acknowledged', 'closed']).optional(),
  category: z.enum(['red', 'orange']).optional(),
  period: z.string().regex(PERIOD_PATTERN).optional(),
  assigned: z.literal('me').optional(),
  unread: z.literal('true').transform(() => true).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
const noteSchema = z.object({ note: z.string().trim().max(500, 'Catatan paling panjang 500 karakter').optional() }).strict();
const assignSchema = z.object({ userId: z.string().uuid('Penanggung jawab tidak valid').nullable() }).strict();

const list = asyncHandler(async (req, res) => {
  const options = listSchema.safeParse(req.query);
  if (!options.success) throw new AppError('Saringan peringatan tidak valid', 400, options.error.flatten());
  const { items, ...meta } = await listAlerts(req.user!.sub, await resolveRequestScope(req), options.data);
  res.json({ data: items, meta });
});

const read = asyncHandler(async (req, res) => {
  await markAlertsRead(req.user!.sub, await resolveRequestScope(req), parseBody(readSchema, req.body).ids);
  res.status(204).send();
});

const record = (req: Request, action: string, alert: Alert, details: Record<string, unknown> = {}) =>
  auditRequest(req, {
    event: `alert.${action}`, action, resource: 'fiscal_alert', resource_id: alert.id,
    details: { region: alert.regionName, period: alert.period, category: alert.category, ...details },
  });

const acknowledge = asyncHandler(async (req, res) => {
  const { note } = parseBody(noteSchema, req.body);
  const alert = await acknowledgeAlert(requestParam(req, 'id'), scopeActor(req), note || null);
  await record(req, 'acknowledged', alert, { note });
  res.json({ data: alert });
});

const reopen = asyncHandler(async (req, res) => {
  const { note } = parseBody(noteSchema, req.body);
  const alert = await reopenAlert(requestParam(req, 'id'), scopeActor(req), note || null);
  await record(req, 'reopened', alert, { note });
  res.json({ data: alert });
});

const assign = asyncHandler(async (req, res) => {
  const { userId } = parseBody(assignSchema, req.body);
  const alert = await assignAlert(requestParam(req, 'id'), scopeActor(req), userId);
  await record(req, userId ? 'assigned' : 'unassigned', alert, { assignee: alert.assignee?.name });
  res.json({ data: alert });
});

const assignees = asyncHandler(async (req, res) => {
  res.json({ data: await listAssignees(requestParam(req, 'id'), scopeActor(req)) });
});

export const alertController = { list, read, acknowledge, reopen, assign, assignees };
