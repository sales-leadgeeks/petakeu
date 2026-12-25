import { Request, Response } from "express";

import { uploadService } from "../services/upload-service";
import { TEMPLATE_FILENAME, buildUploadTemplate } from "../services/upload-template";
import { logAudit } from "../services/audit-service";
import { asyncHandler } from "../utils/async-handler";
import { AppError } from "../utils/app-error";
import { auditRequest } from "../utils/audit-request";
import { logger } from "../utils/logger";
import { uploadsTotal } from "../utils/metrics";
import { isRole } from "../middleware/auth";
import { requestParam } from "../utils/request-param";
import { scopeFilter } from "../utils/revenue-request";
import { scopeActor } from "../services/scope-service";

import type { ScopeActor } from "../types/approval";
import type { ConfirmUploadInput, RegionAliasInput, StagedRowPatch } from "../types/upload";

function actorId(req: Request): string {
  if (!req.user?.sub || !isRole(req.user.role)) throw new AppError('Tidak terautentikasi', 401);
  return req.user.sub;
}

/** The caller as region-scope checks see it. */
function bodyObject(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
}

const handleUpload = asyncHandler(async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) {
    throw new AppError("Tidak ada file yang diunggah", 400);
  }

  const result = await uploadService.enqueueUpload({
    filename: file.originalname,
    mimetype: file.mimetype,
    buffer: file.buffer,
    size: file.size,
    actor: scopeActor(req),
  });

  uploadsTotal.inc({ status: 'queued' });
  logger.info({ uploadId: result.uploadId, filename: file.originalname, size: file.size }, 'Upload queued');

  logAudit({
    event: 'upload.created',
    action: 'upload',
    endpoint: req.originalUrl || '/api/v1/uploads',
    method: 'POST',
    user_id: req.user?.sub,
    resource: 'upload',
    resource_id: result.uploadId,
    status_code: 202,
    ip_address: req.ip,
    user_agent: req.headers['user-agent'] || '',
    details: {
      filename: file.originalname,
      size: file.size,
      hash: result.hash,
    },
  }).catch(() => {});

  res.status(202).json({
    uploadId: result.uploadId,
    status: result.status,
    hash: result.hash,
    alreadyUploaded: result.alreadyUploaded,
  });
});

const listUploads = asyncHandler(async (req: Request, res: Response) => {
  const uploads = await uploadService.listUploads(scopeActor(req));
  res.json({ data: uploads });
});

const getUpload = asyncHandler(async (req: Request, res: Response) => {
  const id = requestParam(req, "id");
  const record = await uploadService.getUpload(id, scopeActor(req));
  if (!record) {
    throw new AppError("Unggahan tidak ditemukan", 404);
  }

  res.json({ data: record });
});

const downloadFile = asyncHandler(async (req: Request, res: Response) => {
  const id = requestParam(req, "id");
  const file = await uploadService.openUploadFile(id, scopeActor(req));
  if (!file) throw new AppError("Berkas asli tidak tersedia untuk akun Anda", 404);
  await auditRequest(req, { event: "upload.downloaded", action: "download", resource: "upload", resource_id: id, details: { filename: file.filename } });
  res.attachment(file.filename).type(file.contentType).send(file.content);
});

const getTemplate = asyncHandler(async (_req: Request, res: Response) => {
  res
    .status(200)
    .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .set('Content-Disposition', `attachment; filename="${TEMPLATE_FILENAME}"`)
    .send(await buildUploadTemplate());
});

const getUploadRows = asyncHandler(async (req: Request, res: Response) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 50);
  const result = await uploadService.getUploadRows(requestParam(req, "id"), page, pageSize, scopeActor(req), { onlyFindings: req.query.findings === 'true' });
  res.json({
    data: result.data,
    meta: {
      page: result.page,
      pageSize: result.pageSize,
      total: result.total,
      totalPages: result.totalPages,
    },
  });
});

const updateUploadRow = asyncHandler(async (req: Request, res: Response) => {
  const body = bodyObject(req);
  // `null` clears a value; only a missing key leaves it as it is.
  const field = <T>(...names: string[]) => names.map((name) => body[name]).find((value) => value !== undefined) as T | undefined;
  const patch: StagedRowPatch = {
    province: field('province'),
    region: field('region', 'regionName'),
    codeBps: field('codeBps', 'code_bps', 'regionCode'),
    source: field('source'),
    revenueType: field('revenueType'),
    excluded: typeof body.excluded === 'boolean' ? body.excluded : undefined,
    period: field('period'),
    grossAmount: field('grossAmount', 'gross_amount'),
    shareAmount: field('shareAmount', 'share_amount'),
    netAmount: field('netAmount', 'net_amount'),
    targetAmount: field('targetAmount', 'target_amount'),
  };
  const revision = body.revision === undefined ? undefined : Number(body.revision);
  const row = await uploadService.updateUploadRow(
    requestParam(req, "id"),
    requestParam(req, "rowId"),
    patch,
    scopeActor(req),
    revision,
  );
  res.json({ data: row });
});

const confirmUpload = asyncHandler(async (req: Request, res: Response) => {
  // Warnings are approved one by one: approving "all" would include ones nobody has read.
  const { acknowledgedWarningIds } = bodyObject(req);
  const record = await uploadService.confirmUpload(requestParam(req, "id"), scopeActor(req), {
    acknowledgedWarningIds: Array.isArray(acknowledgedWarningIds) ? acknowledgedWarningIds.map(String) : undefined,
  });
  res.json({ data: record, persistedRows: record.validRowCount ?? 0 });
});

const cancelUpload = asyncHandler(async (req: Request, res: Response) => {
  const record = await uploadService.cancelUpload(requestParam(req, "id"), scopeActor(req));
  res.json({ data: record });
});

const listRegionAliases = asyncHandler(async (req: Request, res: Response) => {
  const regionId = typeof req.query.regionId === 'string' ? req.query.regionId : undefined;
  const provinceId = typeof req.query.provinceId === 'string' ? req.query.provinceId : undefined;
  const query = typeof req.query.query === 'string' ? req.query.query : undefined;
  const active = typeof req.query.active === 'string' ? req.query.active !== 'false' : undefined;
  const aliases = await uploadService.listRegionAliases({ regionId, provinceId, query, active, ...(await scopeFilter(req, [regionId, provinceId])) });
  res.json({ data: aliases });
});

const createRegionAlias = asyncHandler(async (req: Request, res: Response) => {
  const body = bodyObject(req);
  if (typeof body.alias !== 'string' || typeof body.regionId !== 'string') {
    throw new AppError('alias dan regionId wajib diisi', 400);
  }
  const alias = await uploadService.createRegionAlias(
    { alias: body.alias, regionId: body.regionId } as RegionAliasInput,
    scopeActor(req),
  );
  res.status(201).json({ data: alias });
});

const updateRegionAlias = asyncHandler(async (req: Request, res: Response) => {
  const body = bodyObject(req);
  const alias = await uploadService.updateRegionAlias(requestParam(req, "aliasId"), {
    alias: typeof body.alias === 'string' ? body.alias : undefined,
    regionId: typeof body.regionId === 'string' ? body.regionId : undefined,
    active: body.active === undefined ? undefined : Boolean(body.active),
  }, scopeActor(req));
  res.json({ data: alias });
});

const deleteRegionAlias = asyncHandler(async (req: Request, res: Response) => {
  const alias = await uploadService.deactivateRegionAlias(requestParam(req, "aliasId"), scopeActor(req));
  res.json({ data: alias });
});

export const uploadController = {
  handleUpload,
  getTemplate,
  listUploads,
  getUpload,
  downloadFile,
  getUploadRows,
  updateUploadRow,
  confirmUpload,
  cancelUpload,
  listRegionAliases,
  createRegionAlias,
  updateRegionAlias,
  deleteRegionAlias,
};
