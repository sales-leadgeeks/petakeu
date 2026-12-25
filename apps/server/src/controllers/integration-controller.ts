import { integrationOpenApi } from '../config/integration-openapi';
import { listIntegrationPeriods, listIntegrationRegions, listIntegrationRevenueTypes, readRevenue, readTargets } from '../services/integration-service';
import { figuresQuery } from '../types/integration';
import { asyncHandler } from '../utils/async-handler';
import { AppError } from '../utils/app-error';
import { parseBody } from '../utils/parse-body';

import type { Request } from 'express';

function scopeOf(req: Request) {
  if (!req.apiKey) throw new AppError('Sertakan kunci API pada header Authorization: Bearer', 401);
  return req.apiKey.scope;
}

const openApi = asyncHandler(async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(integrationOpenApi());
});
const regions = asyncHandler(async (req, res) => {
  res.json({ data: await listIntegrationRegions(scopeOf(req)) });
});
const revenueTypes = asyncHandler(async (_req, res) => {
  res.json({ data: await listIntegrationRevenueTypes() });
});
const periods = asyncHandler(async (req, res) => {
  res.json({ data: await listIntegrationPeriods(scopeOf(req)) });
});
const revenue = asyncHandler(async (req, res) => {
  res.json({ data: await readRevenue(scopeOf(req), parseBody(figuresQuery, req.query)) });
});
const targets = asyncHandler(async (req, res) => {
  res.json({ data: await readTargets(scopeOf(req), parseBody(figuresQuery, req.query)) });
});

export const integrationController = { openApi, regions, revenueTypes, periods, revenue, targets };
