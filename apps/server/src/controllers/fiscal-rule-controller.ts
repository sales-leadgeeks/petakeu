import { Request, Response } from 'express';

import { fiscalRuleService } from '../services/fiscal-rule-service';
import { resolveRequestScope } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { uuidParam } from '../utils/revenue-request';
import { endFiscalRuleSchema, fiscalRuleSchema } from '../validators/fiscal-rule';

const listRevenueTypes = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await fiscalRuleService.listRevenueTypes() });
});

const list = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await fiscalRuleService.listRules(await resolveRequestScope(req)) });
});

const preview = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await fiscalRuleService.previewRule(parseBody(fiscalRuleSchema, req.body)) });
});

const create = asyncHandler(async (req: Request, res: Response) => {
  const { rule, superseded } = await fiscalRuleService.createRule(parseBody(fiscalRuleSchema, req.body), req.user!.sub);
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
  const { effectiveTo, reason } = parseBody(endFiscalRuleSchema, req.body);
  const rule = await fiscalRuleService.endRule(uuidParam(requestParam(req, 'id'), 'ID aturan tidak valid'), effectiveTo, reason, req.user!.sub);
  await auditRequest(req, {
    event: 'fiscal_rule.end', action: 'end', resource: 'fiscal_rule', resource_id: rule.id, details: { effectiveTo, reason },
  });
  res.json({ data: rule });
});

export const fiscalRuleController = { listRevenueTypes, list, preview, create, end };
