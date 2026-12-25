import { dismissFailedWork, listFailedWork, retryAllFailedWork, retryFailedWork } from '../services/failed-work-service';
import { FAILED_WORK_KINDS, type FailedWorkKind } from '../types/failed-work';
import { asyncHandler } from '../utils/async-handler';
import { AppError } from '../utils/app-error';
import { requestParam } from '../utils/request-param';

import type { Request } from 'express';

function item(req: Request): [FailedWorkKind, string] {
  const [kind, id] = [requestParam(req, 'kind') as FailedWorkKind, requestParam(req, 'id')];
  if (!FAILED_WORK_KINDS.includes(kind) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new AppError('Pekerjaan tidak ditemukan', 404);
  return [kind, id];
}

const list = asyncHandler(async (_req, res) => {
  const { items, waiting } = await listFailedWork();
  res.json({ data: items, meta: { waiting } });
});

const retry = asyncHandler(async (req, res) => {
  await retryFailedWork(...item(req));
  res.status(204).send();
});

const retryAll = asyncHandler(async (_req, res) => {
  res.json({ data: { started: await retryAllFailedWork() } });
});

const dismiss = asyncHandler(async (req, res) => {
  await dismissFailedWork(...item(req));
  res.status(204).send();
});

export const failedWorkController = { list, retry, retryAll, dismiss };
