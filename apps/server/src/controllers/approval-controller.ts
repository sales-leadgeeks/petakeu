import { Request, Response } from 'express';

import { getPgPool } from '../db/postgres';
import { isRole } from '../middleware/auth';
import { approvalService, normalizeFiscalPeriod } from '../services/approval-service';
import { buildScopeFilter, isUploadVisible, scopeActorFromUser } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';
import { AppError } from '../utils/app-error';
import { requestParam } from '../utils/request-param';
import { APPROVAL_STATUSES } from '../types/approval';

import type { ApprovalActor, ApprovalReviewInput, ApprovalStatus } from '../types/approval';

const MAX_LIST_PAGE_SIZE = 200;

function requestBody(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
}

function actorFromRequest(req: Request): ApprovalActor {
  if (!req.user?.sub || !isRole(req.user.role)) {
    throw new AppError('Tidak terautentikasi', 401);
  }

  return scopeActorFromUser(req.user);
}

function firstString(values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string' && value.length > 0);
}

function uploadIdFromRequest(req: Request): string {
  const uploadId = firstString([requestParam(req, 'uploadId')]);
  if (!uploadId) {
    throw new AppError('ID unggahan wajib diisi', 400);
  }
  return uploadId;
}

function workflowIdFromRequest(req: Request): string {
  const workflowId = firstString([requestParam(req, 'workflowId')]);
  if (!workflowId) {
    throw new AppError('ID alur persetujuan wajib diisi', 400);
  }
  return workflowId;
}

function reviewInput(req: Request): ApprovalReviewInput {
  const body = requestBody(req);
  const notes = body.notes ?? body.reviewNotes ?? body.comment;
  if (notes !== undefined && typeof notes !== 'string') {
    throw new AppError('Catatan tinjauan harus berupa teks', 400);
  }

  const metadata = body.metadata;
  if (metadata !== undefined && (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))) {
    throw new AppError('Metadata tinjauan harus berupa objek', 400);
  }
  // It is kept for good, with every review.
  if (metadata !== undefined && JSON.stringify(metadata).length > 4000) throw new AppError('Metadata tinjauan terlalu panjang', 400);

  return {
    notes: notes as string | undefined,
    metadata: metadata as Record<string, unknown> | undefined,
  };
}

const submit = asyncHandler(async (req: Request, res: Response) => {
  const body = requestBody(req);
  const requestedPeriod = body.period === undefined ? undefined : String(body.period);
  const workflow = await approvalService.submitUpload(
    uploadIdFromRequest(req),
    actorFromRequest(req),
    requestedPeriod
  );
  res.status(200).json({ data: workflow });
});

const review = asyncHandler(async (req: Request, res: Response) => {
  const workflow = await approvalService.reviewWorkflow(
    workflowIdFromRequest(req),
    actorFromRequest(req),
    reviewInput(req)
  );
  res.status(200).json({ data: workflow });
});

const approve = asyncHandler(async (req: Request, res: Response) => {
  const workflow = await approvalService.approveWorkflow(
    workflowIdFromRequest(req),
    actorFromRequest(req)
  );
  res.status(200).json({ data: workflow });
});

const publish = asyncHandler(async (req: Request, res: Response) => {
  const workflow = await approvalService.publishWorkflow(
    workflowIdFromRequest(req),
    actorFromRequest(req)
  );
  res.status(200).json({ data: workflow });
});

const get = asyncHandler(async (req: Request, res: Response) => {
  const workflow = await approvalService.getWorkflow(workflowIdFromRequest(req));
  if (!(await isUploadVisible(getPgPool(), workflow.uploadId, scopeActorFromUser(req.user)))) {
    throw new AppError('Alur persetujuan tidak ditemukan', 404);
  }
  res.status(200).json({ data: workflow });
});

function queryString(req: Request, name: string): string | undefined {
  const value = req.query[name];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new AppError(`Parameter ${name} tidak valid`, 400);
  }
  return value;
}

function positiveIntQuery(req: Request, name: string, fallback: number, max?: number): number {
  const raw = queryString(req, name);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    throw new AppError(`Parameter ${name} tidak valid`, 400);
  }
  return parsed;
}

function statusQuery(req: Request): ApprovalStatus | undefined {
  const status = queryString(req, 'status');
  if (status === undefined) return undefined;
  if (!(APPROVAL_STATUSES as readonly string[]).includes(status)) {
    throw new AppError('Status persetujuan tidak valid', 400);
  }
  return status as ApprovalStatus;
}

const list = asyncHandler(async (req: Request, res: Response) => {
  const page = positiveIntQuery(req, 'page', 1);
  const pageSize = positiveIntQuery(req, 'pageSize', 50, MAX_LIST_PAGE_SIZE);
  const status = statusQuery(req);
  const period = normalizeFiscalPeriod(queryString(req, 'period'), false);
  const result = await approvalService.listWorkflows({
    status,
    period,
    limit: pageSize,
    offset: (page - 1) * pageSize,
    // Region scope (Step 5.3): `undefined` for admins and unscoped users.
    scope: await buildScopeFilter(actorFromRequest(req)),
    viewerId: req.user?.sub,
  });
  res.status(200).json({ data: result.data, total: result.total, page, pageSize });
});

const listLocks = asyncHandler(async (_req: Request, res: Response) => {
  const locks = await approvalService.listFiscalPeriodLocks();
  res.status(200).json({ data: locks });
});

const lockPeriod = asyncHandler(async (req: Request, res: Response) => {
  const body = requestBody(req);
  const period = normalizeFiscalPeriod(requestParam(req, 'period'));
  const reason = body.reason;
  if (reason !== undefined && typeof reason !== 'string') {
    throw new AppError('Alasan penguncian harus berupa teks', 400);
  }

  const lock = await approvalService.lockFiscalPeriod(period, actorFromRequest(req), reason as string | undefined);
  res.status(200).json({ data: lock });
});

const unlockPeriod = asyncHandler(async (req: Request, res: Response) => {
  const body = requestBody(req);
  const period = normalizeFiscalPeriod(requestParam(req, 'period'));
  const reason = body.reason;
  if (reason !== undefined && typeof reason !== 'string') {
    throw new AppError('Alasan pembukaan kunci harus berupa teks', 400);
  }

  const result = await approvalService.unlockFiscalPeriod(
    period,
    actorFromRequest(req),
    reason as string | undefined
  );
  res.status(200).json({ data: result });
});

export const approvalController = {
  submit,
  review,
  approve,
  publish,
  get,
  list,
  listLocks,
  lockPeriod,
  unlockPeriod,
};
