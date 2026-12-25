import { Request, Response } from 'express';
import { z } from 'zod';

import { listPeriods } from '../services/geo-service';
import { getPreviewData } from '../services/report-content-service';
import { reportTemplateService } from '../services/report-template-service';
import { resolveRequestScope } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';
import { AppError } from '../utils/app-error';
import { parseBody } from '../utils/parse-body';
import { currentPeriod, PERIOD_PATTERN } from '../utils/period';
import { requestParam } from '../utils/request-param';
import { reportTemplateIdSchema, reportTemplateInputSchema } from '../validators/report-template';

// Authorization (operator reads, admin writes) is entirely the route middleware's job.

function validationError(error: z.ZodError): AppError {
  return new AppError('Permintaan templat laporan tidak valid', 400, error.flatten());
}

function userSub(req: Request): string {
  if (!req.user?.sub) {
    throw new AppError('Tidak terautentikasi', 401);
  }
  return req.user.sub;
}

function templateId(req: Request): string {
  const parsed = reportTemplateIdSchema.safeParse(requestParam(req, 'id'));
  // A malformed id cannot name a template: answer like an unknown one.
  if (!parsed.success) throw new AppError('Templat tidak ditemukan', 404);
  return parsed.data;
}

const list = asyncHandler(async (_req: Request, res: Response) => {
  const data = await reportTemplateService.listReportTemplates();
  res.json({ data });
});

/** Figures for the preview: the asked month, or the latest one that has any. */
const previewData = asyncHandler(async (req: Request, res: Response) => {
  const scope = await resolveRequestScope(req);
  const { period } = parseBody(z.object({ period: z.string().regex(PERIOD_PATTERN, 'Periode harus berbentuk YYYY-MM').optional() }), req.query);
  const [latest] = period ? [period] : await listPeriods(scope.unrestricted ? {} : { scope: scope.regionIds });
  res.json({ data: await getPreviewData(latest ?? currentPeriod(), scope) });
});

const get = asyncHandler(async (req: Request, res: Response) => {
  const data = await reportTemplateService.getReportTemplate(templateId(req));
  res.json({ data });
});

const create = asyncHandler(async (req: Request, res: Response) => {
  const sub = userSub(req);
  const parsed = reportTemplateInputSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error);

  const data = await reportTemplateService.createReportTemplate(sub, parsed.data);
  res.status(201).json({ data });
});

const update = asyncHandler(async (req: Request, res: Response) => {
  const sub = userSub(req);
  const id = templateId(req);
  const parsed = reportTemplateInputSchema.safeParse(req.body);
  if (!parsed.success) throw validationError(parsed.error);

  const data = await reportTemplateService.updateReportTemplate(sub, id, parsed.data);
  res.json({ data });
});

const remove = asyncHandler(async (req: Request, res: Response) => {
  await reportTemplateService.deleteReportTemplate(templateId(req));
  res.status(204).send();
});

export const reportTemplateController = {
  previewData, list, get, create, update, remove };
