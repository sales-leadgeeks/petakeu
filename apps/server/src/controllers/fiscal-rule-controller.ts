import { Request, Response } from 'express';

import { fiscalRuleService } from '../services/fiscal-rule-service';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { requestParam } from '../utils/request-param';
import { uuidParam } from '../utils/revenue-request';
import { endFiscalRuleSchema, fiscalRuleSchema } from '../validators/fiscal-rule';

import type { z } from 'zod';

function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new AppError(result.error.issues[0]?.message ?? 'Aturan tidak valid', 400, result.error.flatten());
  }
  return result.data;
}

const listRevenueTypes = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await fiscalRuleService.listRevenueTypes() });
});

const list = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await fiscalRuleService.listRules() });
});

const preview = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await fiscalRuleService.previewRule(parse(fiscalRuleSchema, req.body)) });
});

const create = asyncHandler(async (req: Request, res: Response) => {
  const { rule, superseded } = await fiscalRuleService.createRule(parse(fiscalRuleSchema, req.body), req.user!.sub);
  await auditRequest(req, {
    event: 'fiscal_rule.create',
    action: 'create',
    resource: 'fiscal_rule',
    resource_id: rule.id,
    status_code: 201,
    details: {
      revenueType: rule.revenueType, regionId: rule.regionId, rate: rule.rate, effectiveFrom: rule.effectiveFrom,
      effectiveTo: rule.effectiveTo, version: rule.version, reason: rule.reason,
      superseded: superseded && { id: superseded.id, rate: superseded.rate, version: superseded.version },
    },
  });
  res.status(201).json({ data: rule });
});

const end = asyncHandler(async (req: Request, res: Response) => {
  const { effectiveTo, reason } = parse(endFiscalRuleSchema, req.body);
  const rule = await fiscalRuleService.endRule(uuidParam(requestParam(req, 'id'), 'ID aturan tidak valid'), effectiveTo, reason, req.user!.sub);
  await auditRequest(req, {
    event: 'fiscal_rule.end', action: 'end', resource: 'fiscal_rule', resource_id: rule.id, details: { effectiveTo, reason },
  });
  res.json({ data: rule });
});

export const fiscalRuleController = { listRevenueTypes, list, preview, create, end };
