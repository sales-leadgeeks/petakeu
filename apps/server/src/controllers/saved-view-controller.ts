import { createSavedView, deleteSavedView, listSavedViews, updateSavedView } from '../services/saved-view-service';
import { scopeActor } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';
import { AppError } from '../utils/app-error';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { savedViewChangeSchema, savedViewCreateSchema, savedViewListQuerySchema, savedViewParams } from '../validators/saved-view';

import type { Request } from 'express';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A malformed id is answered like an unknown one. */
function viewId(req: Request): string {
  const id = requestParam(req, 'id');
  if (!UUID.test(id)) throw new AppError('Tampilan tidak ditemukan', 404);
  return id;
}

const list = asyncHandler(async (req, res) => {
  const { page } = parseBody(savedViewListQuerySchema, req.query);
  res.json({ data: await listSavedViews(scopeActor(req), page) });
});

const create = asyncHandler(async (req, res) => {
  const input = parseBody(savedViewCreateSchema, req.body);
  res.status(201).json({ data: await createSavedView(scopeActor(req), { ...input, params: savedViewParams(input.page, input.params) }) });
});

const update = asyncHandler(async (req, res) => {
  res.json({ data: await updateSavedView(scopeActor(req), viewId(req), parseBody(savedViewChangeSchema, req.body)) });
});

const remove = asyncHandler(async (req, res) => {
  await deleteSavedView(scopeActor(req), viewId(req));
  res.status(204).send();
});

export const savedViewController = { list, create, update, remove };
