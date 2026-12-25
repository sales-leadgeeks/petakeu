import { createWebhook, deleteWebhook, listWebhooks, pingWebhook } from '../services/webhook-service';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { uuidParam } from '../utils/revenue-request';
import { createWebhookSchema } from '../validators/integration';

import type { Request } from 'express';

const webhookId = (req: Request) => uuidParam(requestParam(req, 'id'), 'ID webhook tidak valid');
const NOT_FOUND = 'Webhook tidak ditemukan';

const list = asyncHandler(async (_req, res) => {
  res.json({ data: await listWebhooks() });
});

const create = asyncHandler(async (req, res) => {
  const created = await createWebhook(parseBody(createWebhookSchema, req.body), req.user!.sub);
  const { id, name, url } = created.webhook;
  await auditRequest(req, { event: 'webhook.create', action: 'create', resource: 'webhooks', resource_id: id, details: { name, url } });
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({ data: created });
});

const remove = asyncHandler(async (req, res) => {
  const id = webhookId(req);
  const name = await deleteWebhook(id);
  if (name === null) throw new AppError(NOT_FOUND, 404);
  await auditRequest(req, { event: 'webhook.delete', action: 'delete', resource: 'webhooks', resource_id: id, details: { name } });
  res.status(204).end();
});

const ping = asyncHandler(async (req, res) => {
  if (!(await pingWebhook(webhookId(req)))) throw new AppError(NOT_FOUND, 404);
  res.status(202).end();
});

export const webhookController = { list, create, remove, ping };
