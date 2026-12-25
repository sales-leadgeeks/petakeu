import { http, HttpResponse } from "msw";


import { allRegions, getScenarioDataset } from "./data/scenarios";
import { authHandlers } from "./auth-handlers";
import { failedWorkHandlers } from "./failed-work-handlers";
import { fiscalRuleHandlers } from "./fiscal-rule-handlers";
import { integrationHandlers } from "./integration-handlers";
import { inboxHandlers } from "./inbox-handlers";
import { reportScheduleHandlers } from "./report-schedule-handlers";
import { savedViewHandlers } from "./saved-view-handlers";
import { actorOf, type MockActor } from "./identity";
import { mockRegionRef, scopesStore } from "./scopes";
import { userHandlers } from "./user-handlers";
import { mockTemplateName, reportTemplateHandlers } from "./report-template-handlers";
import {
  buildAnalyticsOverview,
  buildBoundaries,
  buildChoropleth,
  buildForecast,
  buildLeague,
  buildPeriods,
  buildReportingDetail,
  buildWatchlist,
  deleteReportingNote,
  listTargets,
  parseFilter,
  parseOverviewParams,
  upsertReportingNote,
  upsertTarget
} from "./data/revenue";

import type { RegionLevel } from "../types/region";
import type { ReportType } from "../types/report";
import type { ReportSchedule } from "../types/report-schedule";
import type { DefaultBodyType, HttpResponseResolver as MswHttpResponseResolver, JsonBodyType, PathParams } from "msw";

/**
 * Small compatibility layer for the MSW 1.x handler shape used by the mock
 * data below. MSW 2.x exposes `http`/`HttpResponse`; keeping the legacy shape
 * local lets the fixtures stay readable while still using the supported API.
 */
type RestRequest = {
  url: URL;
  headers: Headers;
  params: Record<string, string>;
  body: Promise<unknown>;
  json: () => Promise<unknown>;
};

type ResponseTransform = {
  status?: number;
  headers?: Record<string, string>;
  json?: JsonBodyType;
  body?: BodyInit | null;
};

type RestContext = {
  status: (status: number) => ResponseTransform;
  json: (body: JsonBodyType) => ResponseTransform;
  set: (name: string, value: string) => ResponseTransform;
  body: (body: BodyInit | null) => ResponseTransform;
};

type LegacyResponse = (...transforms: ResponseTransform[]) => HttpResponse<DefaultBodyType>;

type ResponseResolver<_Request = RestRequest, _Context = RestContext> = (
  req: RestRequest,
  res: LegacyResponse,
  ctx: RestContext
) => HttpResponse<DefaultBodyType> | Promise<HttpResponse<DefaultBodyType>>;

const legacyContext: RestContext = {
  status: (status) => ({ status }),
  json: (json) => ({ json }),
  set: (name, value) => ({ headers: { [name]: value } }),
  body: (body) => ({ body })
};

function legacyResponse(...transforms: ResponseTransform[]): HttpResponse<DefaultBodyType> {
  let status = 200;
  let body: BodyInit | null = null;
  let jsonBody: JsonBodyType;
  let hasJsonBody = false;
  const headers = new Headers();

  for (const transform of transforms) {
    if (transform.status !== undefined) status = transform.status;
    if (transform.headers) {
      for (const [name, value] of Object.entries(transform.headers)) {
        headers.set(name, value);
      }
    }
    if (Object.prototype.hasOwnProperty.call(transform, "json")) {
      jsonBody = transform.json;
      hasJsonBody = true;
    }
    if (Object.prototype.hasOwnProperty.call(transform, "body")) {
      body = transform.body ?? null;
    }
  }

  if (hasJsonBody) {
    return HttpResponse.json(jsonBody, { status, headers });
  }
  return new HttpResponse(body, { status, headers });
}

function adaptRequest(request: Request, params: PathParams) {
  return {
    url: new URL(request.url),
    headers: request.headers,
    params: Object.fromEntries(Object.entries(params ?? {}).map(([key, value]) => [key, String(value)])),
    body: request
      .clone()
      .formData()
      .catch(() => undefined),
    json: () => request.clone().json()
  } satisfies RestRequest;
}

function adaptResolver(resolver: ResponseResolver): MswHttpResponseResolver {
  return async ({ request, params }) => resolver(adaptRequest(request, params), legacyResponse, legacyContext);
}

const rest = {
  get: (path: string, resolver: ResponseResolver) => http.get(path, adaptResolver(resolver)),
  post: (path: string, resolver: ResponseResolver) => http.post(path, adaptResolver(resolver)),
  patch: (path: string, resolver: ResponseResolver) => http.patch(path, adaptResolver(resolver)),
  put: (path: string, resolver: ResponseResolver) => http.put(path, adaptResolver(resolver)),
  delete: (path: string, resolver: ResponseResolver) => http.delete(path, adaptResolver(resolver))
};

interface UploadErrorDetail {
  row: number;
  column: string;
  message: string;
}

interface UploadItem {
  id: string;
  filename: string;
  /** Decoded token `sub` of the uploader (mirrors `uploads.created_by`). */
  createdBy?: string;
  createdByName?: string;
  status: "queued" | "processing" | "parsing" | "awaiting_confirmation" | "parsed" | "persisted" | "cancelled" | "failed";
  errorCount: number;
  createdAt: string;
  objectUrl: string | null;
  shaKey: string;
  errors?: UploadErrorDetail[];
}

interface StagedMockRow {
  rowId: string;
  rowNumber: number;
  location: string | null;
  revision: number;
  /** Resolved mock region (regency by code, else province by name); `null` = unresolved. */
  regionId: string | null;
  regionCode: string;
  regionName: string;
  regionRaw: string;
  regionInFile: string;
  province: string;
  period: string;
  revenueType: string;
  revenueTypeRaw: string | null;
  grossAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  targetAmount: number | null;
  source: string;
  excluded: boolean;
  unchanged: boolean;
  findings: Array<{ id: string; severity: "error" | "warning"; code: string; message: string; column?: string }>;
}

interface ReportJobItem {
  id: string;
  /** Empty: everything the requester may see. */
  regionIds: string[];
  scheduleId?: string;
  scheduleName?: string;
  templateId?: string | null;
  periodFrom: string;
  periodTo: string;
  type: "pdf" | "excel";
  reportType: ReportType;
  revenueTypes: string[];
  status: "queued" | "processing" | "completed" | "failed";
  requestedAt: string;
  updatedAt: string;
  expiresAt?: string;
  expired?: boolean;
  /** Decoded token `sub` of the requester (mirrors server `requested_by`). */
  requestedBy: string | null;
  errorMessage?: string;
}

const uploadsStore: UploadItem[] = [];
const uploadHashes = new Map<string, string>();
const stagedRowsStore = new Map<string, StagedMockRow[]>();
const reportsStore: ReportJobItem[] = [];

type MockApprovalStatus = "draft" | "under_review" | "approved" | "published";

interface MockApprovalWorkflow {
  id: string;
  uploadId: string;
  period: string | null;
  status: MockApprovalStatus;
  submittedBy: string | null;
  submittedByName?: string | null;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  upload: { filename: string | null; createdBy: string | null; rowCount: number | null; confirmedAt: string | null };
}

/** One workflow, as the server answers everywhere but in the list. */
function toWorkflow({ upload: _upload, submittedByName: _name, ...workflow }: MockApprovalWorkflow) {
  return { ...workflow, reviewMetadata: {} };
}
const namedPeople = ({ submittedByName = null, reviewedBy, approvedBy, publishedBy }: MockApprovalWorkflow) =>
  ({ submittedByName, reviewedByName: reviewedBy && "Dewi Lestari", approvedByName: approvedBy && "Dewi Lestari", publishedByName: publishedBy && "Dewi Lestari" });

interface MockPeriodLock {
  period: string;
  lockedAt: string;
  lockedBy: string;
  reason: string | null;
}

function seedApprovals(): MockApprovalWorkflow[] {
  const createdAt = new Date(Date.now() - 86_400_000).toISOString();
  return [
    {
      id: "mock-approval-draft-1",
      uploadId: "mock-upload-approval-1",
      period: "2024-08",
      status: "draft",
      submittedBy: null,
      submittedAt: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNotes: null,
      approvedBy: null,
      approvedAt: null,
      publishedBy: null,
      publishedAt: null,
      createdAt,
      updatedAt: createdAt,
      upload: { filename: "laporan-jatim-2024-08.xlsx", createdBy: "Budi Santoso", rowCount: 38, confirmedAt: createdAt }
    }
  ];
}

/** The file behind the workflow above. */
function seedApprovalUpload() {
  const [{ uploadId, createdAt }] = seedApprovals();
  uploadsStore.push({
    id: uploadId, filename: "laporan-jatim-2024-08.xlsx", createdBy: "operator-demo", createdByName: "Budi Santoso", status: "persisted", errorCount: 0, createdAt, objectUrl: null, shaKey: uploadId
  });
  const names = [["city-surabaya", "3578", "Kota Surabaya", 92_400_000_000], ["reg-malang", "3507", "Kabupaten Malang", 31_250_000_000]] as const;
  stagedRowsStore.set(uploadId, names.map(([regionId, regionCode, regionName, grossAmount], index): StagedMockRow => ({
    rowId: `${uploadId}-row-${index + 1}`, rowNumber: index + 2, location: null, revision: 1, regionId, regionCode, regionName, regionRaw: regionName, regionInFile: regionName, province: "Jawa Timur",
    period: "2024-08", revenueType: "setoran", revenueTypeRaw: null, grossAmount, shareAmount: grossAmount * 0.15, netAmount: grossAmount * 0.85, targetAmount: null, source: "PAD", excluded: false, unchanged: false,
    findings: index === 1 ? [{ id: `${uploadId}-finding`, severity: "warning", code: "duplicate_overwrite", column: "region", message: "Rp 30.000.000.000 yang tersimpan akan diganti menjadi Rp 31.250.000.000" }] : []
  })));
}
seedApprovalUpload();

/** In-memory approval workflows; state machine mirrors `approval-service.ts`. */
const approvalsStore: MockApprovalWorkflow[] = seedApprovals();
/** In-memory fiscal period locks (YYYY-MM). */
const locksStore: MockPeriodLock[] = [];

function nowIso() {
  return new Date().toISOString();
}

const mockActor = (req: RestRequest) => actorOf(req.headers);

function canSeeReportJob(actor: MockActor, job: ReportJobItem) {
  return actor.role === "admin" || job.requestedBy === actor.sub;
}

const MOCK_ROLE_LEVEL: Record<MockActor["role"], number> = { public: 0, viewer: 1, operator: 2, admin: 3 };

function hasMockRole(actor: MockActor, minimum: MockActor["role"]) {
  return MOCK_ROLE_LEVEL[actor.role] >= MOCK_ROLE_LEVEL[minimum];
}

function isPeriodLockedMock(period: string | null | undefined) {
  return Boolean(period && locksStore.some((lock) => lock.period === period.slice(0, 7)));
}

function lockedPeriodResponse(res: LegacyResponse, ctx: RestContext, periods: string[], suffix = "") {
  return res(
    ctx.status(409),
    ctx.json({ error: `Periode ${periods.join(", ")} telah dikunci oleh admin${suffix}.`, details: { lockedPeriods: periods } })
  );
}

// ---------------------------------------------------------------------------
// Region scopes (mirrors server Step 5.3: DB rows by `sub`, no rows = unrestricted)
// ---------------------------------------------------------------------------

function mockExpandScope(regionIds: string[]): Set<string> {
  const expanded = new Set(regionIds);
  for (const region of allRegions) {
    if (region.parentId && expanded.has(region.parentId)) expanded.add(region.id);
  }
  return expanded;
}

function mockScope(actor: MockActor): { unrestricted: boolean; regionIds: Set<string> } {
  const rows = scopesStore.get(actor.sub) ?? [];
  if (actor.role === "admin" || rows.length === 0) return { unrestricted: true, regionIds: new Set() };
  return { unrestricted: false, regionIds: mockExpandScope(rows) };
}

function mockRowRegionId(regionCode: string, provinceName: string): string | null {
  return (
    allRegions.find((region) => region.code === regionCode)?.id ??
    allRegions.find((region) => region.level === "province" && region.name === provinceName)?.id ??
    null
  );
}

function regionScopeResponse(res: LegacyResponse, ctx: RestContext, names: string[], regionIds: string[]) {
  return res(
    ctx.status(403),
    ctx.json({
      error: `Anda tidak memiliki akses untuk wilayah: ${names.length ? names.join(", ") : "wilayah tidak dikenali"}`,
      details: { code: "REGION_SCOPE", regionIds }
    })
  );
}

function uploadApprovalRef(uploadId: string) {
  const workflow = approvalsStore.find((item) => item.uploadId === uploadId);
  return workflow ? { workflowId: workflow.id, status: workflow.status } : null;
}

function getScenarioKey(req: RestRequest) {
  return req.url.searchParams.get("scenario") ?? req.headers.get("x-scenario") ?? "normal";
}

function isPublicRequest(req: RestRequest) {
  return req.url.searchParams.get("public") === "1" || req.url.searchParams.get("public") === "true";
}

function updateUploadStatuses() {
  const now = Date.now();
  uploadsStore.forEach((upload) => {
    const created = new Date(upload.createdAt).getTime();
    const age = now - created;
    if (upload.status === "queued" && age > 1500) {
      upload.status = "processing";
    }
    if (upload.status === "processing" && age > 3000) {
      upload.status = "parsing";
    }
    if (upload.status === "parsing" && age > 4500) {
      upload.status = "awaiting_confirmation";
      if (upload.status === "awaiting_confirmation" && !upload.objectUrl) {
        upload.objectUrl = `https://storage.petakeu.local/uploads/${upload.id}.xlsx`;
      }
    }
  });
}

function updateReportStatuses() {
  const now = Date.now();
  reportsStore.forEach((job) => {
    const requested = new Date(job.requestedAt).getTime();
    const age = now - requested;
    if (job.status === "queued" && age > 500) {
      job.status = "completed";
      job.updatedAt = nowIso();
      job.expiresAt = new Date(Date.now() + 3600_000).toISOString();
    }
    if (job.status === "processing" && age > 1000) {
      job.status = "completed";
      job.updatedAt = nowIso();
      job.expiresAt = new Date(Date.now() + 3600_000).toISOString();
    }
    if (job.status === "completed" && job.expiresAt && new Date(job.expiresAt).getTime() < now) {
      job.expired = true;
    }
  });
}

function paginate<T>(items: T[], pageParam?: string | null, sizeParam?: string | null) {
  const page = Math.max(Number(pageParam ?? "1"), 1);
  const pageSize = Math.max(Number(sizeParam ?? "25"), 1);
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  return {
    data: items.slice(start, end),
    meta: {
      page,
      pageSize,
      total: items.length,
      totalPages: Math.ceil(items.length / pageSize) || 1
    }
  };
}

async function computeFileHash(file: File) {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

// Handlers implementation
const handleGetRegions: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const level = req.url.searchParams.get("level") as RegionLevel | null;
  const parent = req.url.searchParams.get("parent");

  const filtered = allRegions.filter((region) => {
    if (level && region.level !== level) {
      return false;
    }
    if (parent && region.parentId !== parent) {
      return false;
    }
    return true;
  });

  const { data, meta } = paginate(filtered, req.url.searchParams.get("page"), req.url.searchParams.get("pageSize"));

  return res(
    ctx.status(200),
    ctx.json({
      data,
      meta
    })
  );
};

const handleGetPeriods: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  // Mirrors GET /api/geo/periods: distinct months with data, newest first.
  return res(ctx.status(200), ctx.json({ data: buildPeriods(dataset, isPublicRequest(req)) }));
};

// Mirrors GET /api/meta/freshness. Until an upload is confirmed in this session, the
// scenario's data is treated as loaded on the 1st of the month after its latest period.
let freshnessOverride: { dataAsOf: string; lastUploadId: string } | null = null;

const handleGetFreshness: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const latest = buildPeriods(getScenarioDataset(getScenarioKey(req)))[0];
  const match = latest ? /^(\d{4})-(\d{2})/.exec(latest) : null;
  const seededAsOf = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]), 1, 2, 0, 0)).toISOString() : null;
  const dataAsOf = freshnessOverride?.dataAsOf ?? seededAsOf;
  return res(
    ctx.status(200),
    ctx.json({
      data: {
        dataAsOf,
        mvRefreshedAt: dataAsOf,
        lastUploadId: freshnessOverride?.lastUploadId ?? null
      }
    })
  );
};

const handleGetBoundaries: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) =>
  res(ctx.status(200), ctx.json({ data: buildBoundaries(req.url.searchParams.get("level") === "1" ? 1 : 2, req.url.searchParams.get("parent") ?? undefined) }));

const handleGetForecast: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  return res(ctx.status(200), ctx.json({ data: buildForecast(dataset, req.url.searchParams.get("period") ?? dataset.defaultPeriod, parseFilter(req.url.searchParams)) }));
};

const handleGetChoropleth: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (window.sessionStorage.getItem("petakeu.mock-fail") === "choropleth") {
    return res(ctx.status(500), ctx.json({ error: "Terjadi kesalahan pada server" }));
  }
  const scenarioKey = getScenarioKey(req);
  const dataset = getScenarioDataset(scenarioKey);
  const period = req.url.searchParams.get("period") ?? dataset.defaultPeriod;
  const parent = req.url.searchParams.get("parent") ?? undefined;
  if (parent && !allRegions.some((region) => region.id === parent && region.level === "province")) return res(ctx.status(404), ctx.json({ error: "Provinsi tidak ditemukan" }));
  return res(
    ctx.status(200),
    ctx.json(buildChoropleth(dataset, period, parseFilter(req.url.searchParams), isPublicRequest(req), { level: req.url.searchParams.get("level") === "1" ? 1 : 2, parent }))
  );
};

const handlePostUploads: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  let file: File | null = null;
  try {
    const formData = (await req.body) as FormData;
    const f = formData?.get?.("file");
    if (f instanceof File) {
      file = f;
    }
  } catch {
    file = null;
  }

  if (!file) {
    return res(ctx.status(400), ctx.json({ error: "Tidak ada file yang diunggah" }));
  }

  const shaKey = await computeFileHash(file);
  const known = uploadHashes.get(shaKey);
  if (known) {
    return res(ctx.status(202), ctx.json({ uploadId: known, status: uploadsStore.find((item) => item.id === known)?.status ?? "persisted", hash: shaKey, alreadyUploaded: true }));
  }

  const uploadId = crypto.randomUUID();
  const hasErrors = file.name.toLowerCase().includes("error");
  const errors: UploadErrorDetail[] | undefined = hasErrors
    ? [
        { row: 12, column: "setoran", message: "Nilai negatif tidak diperbolehkan" },
        { row: 25, column: "periode", message: "Format periode tidak valid" }
      ]
    : undefined;

  const uploader = mockActor(req);
  uploadsStore.unshift({
    id: uploadId,
    filename: file.name,
    createdBy: uploader.sub,
    createdByName: uploader.name,
    status: "queued",
    errorCount: errors?.length ?? 0,
    createdAt: nowIso(),
    objectUrl: null,
    shaKey,
    errors
  });
  stagedRowsStore.set(uploadId, [
    {
      rowId: `${uploadId}-row-1`,
      rowNumber: 2,
      location: null,
      revision: 0,
      regionId: mockRowRegionId("3301", "Jawa Tengah"),
      regionCode: "3301",
      regionName: "Cilacap",
      regionRaw: "Cilacap",
      regionInFile: "Cilacap",
      province: "Jawa Tengah",
      period: "2024-09",
      revenueType: "setoran",
      revenueTypeRaw: null,
      grossAmount: hasErrors ? null : 1_500_000_000,
      shareAmount: hasErrors ? null : 225_000_000,
      netAmount: hasErrors ? null : 1_275_000_000,
      targetAmount: 1_600_000_000,
      source: "PAD",
      excluded: false,
      unchanged: false,
      findings: hasErrors
        ? [{ id: `${uploadId}-finding-1`, severity: "error", code: "invalid_number", column: "gross_amount", message: 'Nominal bruto "satu miliar" bukan angka yang valid' }]
        : []
    }
  ]);
  uploadHashes.set(shaKey, uploadId);

  return res(ctx.status(202), ctx.json({ uploadId, status: "queued", hash: shaKey, alreadyUploaded: false }));
};

/** `UploadRecord` as the server sends it, with the counters derived from the staged rows. */
const isValidRow = (row: StagedMockRow) => !row.findings.some((finding) => finding.severity === "error");
const countFindings = (rows: StagedMockRow[], severity: "error" | "warning") => rows.flatMap((row) => row.findings).filter((finding) => finding.severity === severity).length;

/** After a change the server answers without names and workflow; the page asks again for those. */
function toChangedUpload(upload: UploadItem) {
  const { approval: _approval, fileAvailable: _available, ...record } = toUploadRecord(upload);
  return { ...record, createdByName: null };
}

/** A row as the server sends it. */
function toStagedRowAnswer(uploadId: string, row: StagedMockRow) {
  const errorCount = countFindings([row], "error");
  return {
    ...row, id: row.rowId, uploadId, provinceRaw: row.province, codeBpsRaw: row.regionCode, sourceRaw: row.source, regionLevel: 2, provinceRegionId: allRegions.find((region) => region.id === row.regionId)?.parentId ?? row.regionId, rawValues: {},
    status: errorCount > 0 ? "invalid" : "valid", errorCount, warningCount: countFindings([row], "warning"), createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z"
  };
}

function toUploadRecord(upload: UploadItem) {
  const rows = (stagedRowsStore.get(upload.id) ?? []).filter((row) => !row.excluded);
  const periods = rows.map((row) => row.period).sort();
  return {
    uploadId: upload.id,
    filename: upload.filename,
    mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 1024,
    hash: upload.shaKey,
    status: upload.status,
    createdAt: upload.createdAt,
    updatedAt: upload.createdAt,
    createdBy: upload.createdBy ?? null,
    createdByName: upload.createdByName ?? null,
    fileAvailable: true,
    errorCount: upload.errorCount,
    errors: upload.errors ?? [],
    rowCount: rows.length,
    validRowCount: rows.filter(isValidRow).length,
    warningCount: countFindings(rows, "warning"),
    confirmedBy: upload.status === "persisted" ? upload.createdBy ?? null : null,
    confirmedAt: upload.status === "persisted" ? upload.createdAt : null,
    committedAt: upload.status === "persisted" ? upload.createdAt : null,
    cancelledBy: upload.status === "cancelled" ? upload.createdBy ?? null : null,
    cancelledAt: upload.status === "cancelled" ? upload.createdAt : null,
    summary: {
      totalRows: rows.length,
      validRows: rows.filter(isValidRow).length,
      errorCount: countFindings(rows, "error"),
      warningCount: countFindings(rows, "warning"),
      excludedRows: (stagedRowsStore.get(upload.id)?.length ?? 0) - rows.length,
      unchangedRows: rows.filter((row) => row.unchanged).length,
      totalAmount: rows.reduce((sum, row) => sum + (row.grossAmount ?? 0), 0),
      periodRange: periods.length ? { from: periods[0], to: periods[periods.length - 1] } : { from: null, to: null }
    },
    approval: uploadApprovalRef(upload.id)
  };
}

const handleGetUploads: ResponseResolver<RestRequest, RestContext> = (_req, res, ctx) => {
  updateUploadStatuses();
  return res(ctx.status(200), ctx.json({ data: uploadsStore.map(toUploadRecord) }));
};

const handleGetAuditLogs: ResponseResolver<RestRequest, RestContext> = (_req, res, ctx) =>
  res(
    ctx.status(200),
    ctx.json({
      total: 1,
      data: [
        {
          id: "audit-mock-1",
          timestamp: "2026-08-12T01:00:00.000Z",
          event: "upload.created",
          request_id: "req-mock-1",
          user_id: "dev-user",
          user_name: "Pengembang",
          action: "upload",
          resource: "upload",
          resource_id: "upload-1",
          endpoint: "/api/uploads",
          method: "POST",
          status_code: 201,
          ip_address: "127.0.0.1",
          user_agent: "msw",
          details: null
        }
      ]
    })
  );

const handleExportAuditLogs: ResponseResolver<RestRequest, RestContext> = (_req, res, ctx) =>
  res(
    ctx.status(200),
    ctx.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ctx.body(new Uint8Array([0x50, 0x4b, 0x05, 0x06]))
  );

const handleGetUploadById: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  updateUploadStatuses();
  const { id } = req.params as { id: string };
  const upload = uploadsStore.find((item) => item.id === id);
  if (!upload) return res(ctx.status(404), ctx.json({ error: "Unggahan tidak ditemukan" }));
  return res(ctx.status(200), ctx.json({ data: toUploadRecord(upload) }));
};

const handleGetUploadRows: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const { id } = req.params as { id: string };
  const rows = stagedRowsStore.get(id);
  if (!rows) return res(ctx.status(404), ctx.json({ error: "Baris unggahan tidak ditemukan" }));
  const wanted = req.url.searchParams.get("findings") === "true" ? rows.filter((row) => row.findings.length > 0) : rows;
  const { data, meta } = paginate(wanted, req.url.searchParams.get("page"), req.url.searchParams.get("pageSize"));
  return res(ctx.status(200), ctx.json({ data: data.map((row) => toStagedRowAnswer(id, row)), meta }));
};

/** "." groups thousands and "," starts the decimals, but "1250.5" can only be a decimal point. */
function parseTypedAmount(value: string): number {
  const digits = value.replace(/^rp\.?\s*/i, "").replace(/\s/g, "");
  if (/^\d+\.\d{1,2}$/.test(digits)) return Number(digits);
  return Number(digits.replace(/\./g, "").replace(",", "."));
}

const handlePatchUploadRow: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const { id, rowId } = req.params as { id: string; rowId: string };
  const row = stagedRowsStore.get(id)?.find((item) => item.rowId === rowId);
  if (!row) return res(ctx.status(404), ctx.json({ error: "Baris unggahan tidak ditemukan" }));
  const { revision, ...patch } = (await req.json()) as Omit<Partial<StagedMockRow>, "grossAmount" | "shareAmount" | "netAmount" | "targetAmount"> &
    Partial<Record<"grossAmount" | "shareAmount" | "netAmount" | "targetAmount", string | null>> & { codeBps?: string };
  if (revision !== undefined && revision !== row.revision) return res(ctx.status(409), ctx.json({ error: "Baris telah berubah; muat ulang sebelum mengedit" }));
  const scope = mockScope(mockActor(req));
  if (!scope.unrestricted) {
    const nextCode = patch.regionCode ?? patch.codeBps;
    const nextRegionId = nextCode ? mockRowRegionId(nextCode, patch.province ?? row.province) : row.regionId;
    if (row.regionId && !scope.regionIds.has(row.regionId)) {
      return regionScopeResponse(res, ctx, [row.regionName], [row.regionId]);
    }
    if (!nextRegionId || !scope.regionIds.has(nextRegionId)) {
      return regionScopeResponse(res, ctx, nextRegionId ? [mockRegionRef(nextRegionId).name] : [], nextRegionId ? [nextRegionId] : []);
    }
    patch.regionId = nextRegionId;
  }
  // Amounts arrive as typed: "." groups thousands, "," starts the decimals.
  const amounts = Object.fromEntries(
    (["grossAmount", "shareAmount", "netAmount", "targetAmount"] as const)
      .filter((field) => patch[field] !== undefined)
      .map((field) => [field, patch[field] === null ? null : parseTypedAmount(String(patch[field]))])
  );
  const grossAmount = amounts.grossAmount === undefined ? row.grossAmount : amounts.grossAmount;
  const findings: StagedMockRow["findings"] = patch.excluded || grossAmount !== null
    ? []
    : [{ id: `${row.rowId}-empty-${row.revision + 1}`, severity: "warning", code: "missing_amount", column: "gross_amount", message: "Nominal kosong; wilayah ini tetap tercatat belum lapor" }];
  Object.assign(row, patch, amounts, { revision: row.revision + 1, findings, ...(patch.regionName ? { regionRaw: patch.regionName } : {}) });
  return res(ctx.status(200), ctx.json({ data: toStagedRowAnswer(id, row) }));
};

const handleConfirmUpload: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const { id } = req.params as { id: string };
  const upload = uploadsStore.find((item) => item.id === id);
  if (!upload) return res(ctx.status(404), ctx.json({ error: "Unggahan tidak ditemukan" }));
  const scope = mockScope(mockActor(req));
  if (!scope.unrestricted) {
    const stagedRows = stagedRowsStore.get(id) ?? [];
    const outside = stagedRows.filter((row) => !row.regionId || !scope.regionIds.has(row.regionId));
    if (stagedRows.length === 0 || outside.length > 0) {
      return regionScopeResponse(
        res,
        ctx,
        [...new Set(outside.map((row) => row.regionName))],
        [...new Set(outside.map((row) => row.regionId).filter((value): value is string => Boolean(value)))]
      );
    }
  }
  const lockedPeriods = [
    ...new Set((stagedRowsStore.get(id) ?? []).map((row) => row.period.slice(0, 7)).filter((period) => isPeriodLockedMock(period)))
  ].sort();
  if (lockedPeriods.length > 0) {
    return lockedPeriodResponse(res, ctx, lockedPeriods, "; unggahan tidak dapat dikonfirmasi");
  }
  const findings = (stagedRowsStore.get(id) ?? []).filter((row) => !row.excluded).flatMap((row) => row.findings);
  if (findings.some((finding) => finding.severity === "error")) {
    return res(ctx.status(409), ctx.json({ error: "Unggahan berisi kesalahan validasi yang harus diperbaiki" }));
  }
  const { acknowledgedWarningIds = [] } = ((await req.json().catch(() => null)) ?? {}) as { acknowledgedWarningIds?: string[] };
  if (findings.some((finding) => finding.severity === "warning" && !acknowledgedWarningIds.includes(finding.id))) {
    return res(ctx.status(409), ctx.json({ error: "Semua peringatan harus disetujui sebelum konfirmasi" }));
  }
  upload.status = "persisted";
  freshnessOverride = { dataAsOf: new Date().toISOString(), lastUploadId: id };
  const record = toChangedUpload(upload);
  return res(ctx.status(200), ctx.json({ data: record, persistedRows: record.validRowCount }));
};

const handleCancelUpload: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const { id } = req.params as { id: string };
  const upload = uploadsStore.find((item) => item.id === id);
  if (!upload) return res(ctx.status(404), ctx.json({ error: "Unggahan tidak ditemukan" }));
  upload.status = "cancelled";
  return res(ctx.status(200), ctx.json({ data: toChangedUpload(upload) }));
};

const handleGetUploadFile: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const upload = uploadsStore.find((item) => item.id === req.params.id);
  if (!upload) return res(ctx.status(404), ctx.json({ error: "Berkas asli tidak tersedia untuk akun Anda" }));
  return res(ctx.status(200), ctx.set("Content-Disposition", `attachment; filename="${upload.filename}"`), ctx.body("contoh"));
};

const handleGetUploadTemplate: ResponseResolver<RestRequest, RestContext> = (_req, res, ctx) => {
  return res(
    ctx.status(200),
    ctx.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ctx.set("Content-Disposition", 'attachment; filename="template-setoran-petakeu.xlsx"'),
    // An empty zip is enough for a mocked download.
    ctx.body(new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]))
  );
};

// ---------------------------------------------------------------------------
// Region aliases (mirrors server: GET viewer+, POST operator+, PATCH/DELETE admin; DELETE = soft deactivate)
// ---------------------------------------------------------------------------

interface MockRegionAlias {
  id: string;
  aliasId: string;
  alias: string;
  normalizedAlias: string;
  regionId: string;
  level: number;
  parentId: string | null;
  active: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

function normalizeMockAlias(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function mockAlias(aliasId: string, alias: string, regionId: string, active: boolean, updatedAt: string): MockRegionAlias {
  const parentId = allRegions.find((region) => region.id === regionId)?.parentId ?? null;
  return { id: aliasId, aliasId, alias, normalizedAlias: normalizeMockAlias(alias), regionId, level: 2, parentId, active, createdBy: "admin-demo", updatedBy: "admin-demo", createdAt: updatedAt, updatedAt };
}

/** In-memory `region_aliases`, seeded for the admin alias page. */
const aliasesStore: MockRegionAlias[] = [
  mockAlias("alias-sby", "Surabaya", "city-surabaya", true, "2026-09-01T03:00:00.000Z"),
  mockAlias("alias-bdg", "Kodya Bandung", "city-bandung", true, "2026-09-02T04:30:00.000Z"),
  mockAlias("alias-mks", "Ujung Pandang", "city-makassar", false, "2026-08-15T08:15:00.000Z")
];

function aliasConflict(normalizedAlias: string, regionId: string, exceptId?: string): boolean {
  const parentId = allRegions.find((region) => region.id === regionId)?.parentId ?? null;
  return aliasesStore.some(
    (item) =>
      item.aliasId !== exceptId &&
      item.normalizedAlias === normalizedAlias &&
      (allRegions.find((region) => region.id === item.regionId)?.parentId ?? null) === parentId
  );
}

const handleGetRegionAliases: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const query = normalizeMockAlias(req.url.searchParams.get("query") ?? "");
  const activeParam = req.url.searchParams.get("active");
  const regionId = req.url.searchParams.get("regionId");
  const data = aliasesStore
    .filter((item) => !query || item.normalizedAlias.includes(query))
    .filter((item) => activeParam === null || item.active === (activeParam !== "false"))
    .filter((item) => !regionId || item.regionId === regionId)
    .sort((a, b) => a.normalizedAlias.localeCompare(b.normalizedAlias))
    .map((item) => {
      const { code, name } = allRegions.find((region) => region.id === item.regionId) ?? { code: "", name: item.regionId };
      return { ...item, region: { code, name }, regionName: name };
    });
  return res(ctx.status(200), ctx.json({ data }));
};

const handlePostRegionAliases: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const body = (await req.json()) as { alias?: unknown; regionId?: unknown };
  if (typeof body.alias !== "string" || typeof body.regionId !== "string") {
    return res(ctx.status(400), ctx.json({ error: "alias dan regionId wajib diisi" }));
  }
  const alias = body.alias.trim();
  if (!alias || alias.length > 200) return res(ctx.status(400), ctx.json({ error: "Alias harus berisi 1-200 karakter" }));
  const created = mockAlias(crypto.randomUUID(), alias, body.regionId, true, new Date().toISOString());
  if (aliasConflict(created.normalizedAlias, created.regionId)) {
    return res(ctx.status(409), ctx.json({ error: "Alias sudah ada dalam cakupan ini" }));
  }
  aliasesStore.push(created);
  return res(ctx.status(201), ctx.json({ data: created }));
};

const handlePatchRegionAlias: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  if (mockActor(req).role !== "admin") return forbidden(res, ctx);
  const item = aliasesStore.find((candidate) => candidate.aliasId === String(req.params.aliasId));
  if (!item) return res(ctx.status(404), ctx.json({ error: "Alias wilayah tidak ditemukan" }));
  const body = (await req.json()) as { alias?: unknown; regionId?: unknown; active?: unknown };
  const alias = typeof body.alias === "string" ? body.alias.trim() : item.alias;
  if (!alias || alias.length > 200) return res(ctx.status(400), ctx.json({ error: "Alias harus berisi 1-200 karakter" }));
  const normalizedAlias = normalizeMockAlias(alias);
  if (!normalizedAlias) return res(ctx.status(400), ctx.json({ error: "Alias harus berisi huruf atau angka" }));
  const regionId = typeof body.regionId === "string" ? body.regionId : item.regionId;
  if (aliasConflict(normalizedAlias, regionId, item.aliasId)) {
    return res(ctx.status(409), ctx.json({ error: "Alias sudah ada dalam cakupan ini" }));
  }
  Object.assign(item, mockAlias(item.aliasId, alias, regionId, body.active === undefined ? item.active : Boolean(body.active), new Date().toISOString()));
  return res(ctx.status(200), ctx.json({ data: item }));
};

const handleDeleteRegionAlias: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (mockActor(req).role !== "admin") return forbidden(res, ctx);
  const item = aliasesStore.find((candidate) => candidate.aliasId === String(req.params.aliasId));
  if (!item) return res(ctx.status(404), ctx.json({ error: "Alias wilayah tidak ditemukan" }));
  item.active = false;
  item.updatedAt = new Date().toISOString();
  return res(ctx.status(200), ctx.json({ data: item }));
};

const handleGetReportingMatrix: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const { regionId, period } = req.params as { regionId: string; period: string };
  const detail = buildReportingDetail(getScenarioDataset(getScenarioKey(req)), regionId, period, parseFilter(req.url.searchParams).revenueTypes);
  if (!detail) return res(ctx.status(404), ctx.json({ error: "Wilayah tidak ditemukan" }));
  return res(ctx.status(200), ctx.json({ data: detail }));
};

const handleGetWatchlist: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const filter = { ...parseFilter(req.url.searchParams), publishedOnly: isPublicRequest(req) };
  return res(ctx.status(200), ctx.json({ data: buildWatchlist(dataset, req.url.searchParams.get("periode") ?? dataset.defaultPeriod, filter) }));
};

const handleGetLeague: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const filter = { ...parseFilter(req.url.searchParams), publishedOnly: isPublicRequest(req) };
  return res(ctx.status(200), ctx.json({ data: buildLeague(dataset, req.url.searchParams.get("periode") ?? dataset.defaultPeriod, filter) }));
};

const handleGetMe: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const actor = mockActor(req);
  const scope = mockScope(actor);
  const assigned = scope.unrestricted ? [] : scopesStore.get(actor.sub) ?? [];
  return res(
    ctx.status(200),
    ctx.json({
      data: {
        sub: actor.sub,
        email: actor.email,
        name: actor.name,
        role: actor.role,
        scope: { unrestricted: scope.unrestricted, regionIds: [...scope.regionIds], regions: assigned.map(mockRegionRef) }
      }
    })
  );
};

const NOTE_PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Mirrors `PUT /analytics/reporting-matrix/:regionId/:period/note` (operator+). */
const handlePutReportingNote: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "operator")) return forbidden(res, ctx);
  const { regionId, period } = req.params as { regionId: string; period: string };
  const body = (await req.json().catch(() => null)) as { note?: unknown } | null;
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (!NOTE_PERIOD_PATTERN.test(period) || note.length < 1 || note.length > 2000) {
    return res(ctx.status(400), ctx.json({ error: "Permintaan analitik tidak valid" }));
  }
  return res(ctx.status(200), ctx.json({ data: upsertReportingNote(regionId, period, note, actor.sub) }));
};

/** Mirrors `DELETE /analytics/reporting-matrix/:regionId/:period/note` (operator+). */
const handleDeleteReportingNote: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "operator")) return forbidden(res, ctx);
  const { regionId, period } = req.params as { regionId: string; period: string };
  if (!deleteReportingNote(regionId, period)) {
    return res(ctx.status(404), ctx.json({ error: "Catatan tidak ditemukan" }));
  }
  return res(ctx.status(204));
};

const handleGetAnalyticsOverview: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const params = parseOverviewParams(req.url.searchParams, dataset);
  if (params.from > params.to) return res(ctx.status(400), ctx.json({ error: "Rentang periode tidak valid" }));
  return res(ctx.status(200), ctx.json({ data: buildAnalyticsOverview(dataset, params) }));
};

const handleGetAnalyticsTargets: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const search = req.url.searchParams;
  const data = listTargets(dataset, {
    regionId: search.get("regionId") ?? undefined,
    period: search.get("period") ?? undefined,
    from: search.get("from") ?? undefined,
    to: search.get("to") ?? undefined,
    ...parseFilter(search)
  });
  return res(ctx.status(200), ctx.json({ data }));
};

const handlePostAnalyticsTargets: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const actor = mockActor(req);
  if (!hasMockRole(actor, "operator")) return forbidden(res, ctx);
  const body = await req.json().catch(() => null);
  const period = typeof (body as { period?: unknown } | null)?.period === "string" ? (body as { period: string }).period : null;
  // Mirrors `registerTarget`'s lock pre-check (409 before any write).
  if (period && isPeriodLockedMock(period)) return lockedPeriodResponse(res, ctx, [period.slice(0, 7)]);
  const result = upsertTarget(dataset, body, actor.sub);
  if (!result.ok) {
    return res(ctx.status(result.status), ctx.json({ error: result.message }));
  }
  return res(ctx.status(201), ctx.json({ data: result.target }));
};

/** `ReportJob` as the server sends it. A new one comes without the names of its template and schedule. */
function toReportJob(job: ReportJobItem, named = true) {
  return {
    jobId: job.id,
    status: job.status,
    period: job.periodTo,
    periodFrom: job.periodFrom,
    periodTo: job.periodTo,
    regionIds: job.regionIds,
    provinceIds: [],
    ...(named && job.scheduleId ? { scheduleId: job.scheduleId, scheduleName: job.scheduleName } : {}),
    ...(job.templateId ? { templateId: job.templateId, ...(named ? { templateName: mockTemplateName(job.templateId) ?? undefined } : {}) } : {}),
    format: job.type,
    reportType: job.reportType,
    revenueTypes: job.revenueTypes,
    rankingCriterion: "total",
    amountBasis: "gross",
    fileAvailable: job.status === "completed" && !job.expired,
    requestedAt: job.requestedAt,
    updatedAt: job.updatedAt,
    expiresAt: job.expiresAt,
    requestedBy: job.requestedBy ?? undefined,
    errorMessage: job.errorMessage
  };
}

function addReport(report: Omit<ReportJobItem, "id" | "status" | "requestedAt" | "updatedAt">): ReportJobItem {
  const job: ReportJobItem = { ...report, id: crypto.randomUUID(), status: "queued", requestedAt: nowIso(), updatedAt: nowIso(), expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), expired: false, errorMessage: undefined };
  reportsStore.unshift(job);
  return job;
}

/** What the scheduler of the server does when a schedule runs. */
function addScheduledReport(_request: Request, schedule: ReportSchedule): string {
  const period = getScenarioDataset("normal").defaultPeriod;
  return addReport({
    regionIds: schedule.regionIds, periodFrom: period, periodTo: period, type: schedule.format, reportType: schedule.reportType, revenueTypes: schedule.revenueTypes,
    requestedBy: schedule.owner.id, scheduleId: schedule.id, scheduleName: schedule.name, templateId: schedule.templateId
  }).id;
}

const handlePostReportExport: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const body = (await req.json().catch(() => ({}))) as {
    period?: string;
    from?: string;
    to?: string;
    regionIds?: string[];
    format?: string;
    reportType?: ReportType;
    revenueTypes?: string[];
    templateId?: string;
  };
  if (!body.regionIds?.length || (body.format !== "pdf" && body.format !== "excel")) {
    return res(ctx.status(400), ctx.json({ error: "Data permintaan laporan tidak valid" }));
  }
  const period = body.period ?? body.to ?? body.from ?? "2025-08";
  const job = addReport({
    regionIds: body.regionIds, periodFrom: body.from ?? period, periodTo: body.to ?? period, type: body.format, reportType: body.reportType ?? "full", revenueTypes: body.revenueTypes ?? [],
    requestedBy: mockActor(req).sub, templateId: body.templateId
  });
  return res(ctx.status(201), ctx.json({ data: toReportJob(job, false) }));
};

const handleGetReports: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  updateReportStatuses();
  const actor = mockActor(req);
  const statusFilter = req.url.searchParams.get("status");
  const limit = Math.min(Math.max(Number(req.url.searchParams.get("limit") ?? "100") || 100, 1), 100);
  const data = reportsStore
    .filter((job) => canSeeReportJob(actor, job) && (!statusFilter || job.status === statusFilter))
    .slice(0, limit)
    .map((job) => toReportJob(job));
  return res(ctx.status(200), ctx.json({ data }));
};

const handleGetReportById: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  updateReportStatuses();
  const job = reportsStore.find((item) => item.id === req.params.id);
  if (!job || !canSeeReportJob(mockActor(req), job)) return res(ctx.status(404), ctx.json({ error: "Laporan tidak ditemukan" }));
  return res(ctx.status(200), ctx.json({ data: toReportJob(job) }));
};

const handleRepeatReport: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const job = reportsStore.find((item) => item.id === req.params.id);
  if (!job || !canSeeReportJob(mockActor(req), job)) return res(ctx.status(404), ctx.json({ error: "Laporan tidak ditemukan" }));
  const again = addReport({ ...job, requestedBy: mockActor(req).sub, scheduleId: undefined, scheduleName: undefined });
  return res(ctx.status(201), ctx.json({ data: toReportJob(again, false) }));
};

const handleGetReportFile: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  updateReportStatuses();
  const job = reportsStore.find((item) => item.id === req.params.id);
  if (!job || job.status !== "completed" || job.expired || !canSeeReportJob(mockActor(req), job)) return res(ctx.status(404), ctx.json({ error: "Laporan tidak ditemukan" }));
  return res(ctx.status(200), ctx.set("Content-Disposition", `attachment; filename="laporan-petakeu-${job.periodTo}.${job.type === "pdf" ? "pdf" : "xlsx"}"`), ctx.body("%PDF-1.7 contoh"));
};

const handleGetHealthz: ResponseResolver<RestRequest, RestContext> = (_req, res, ctx) => {
  return res(
    ctx.status(200),
    ctx.json({
      status: "healthy",
      timestamp: new Date().toISOString(),
      uptime: 100,
      checks: {
        database: {
          status: "healthy",
          latencyMs: 4,
          details: {
            query: "SELECT 1 AS alive, PostGIS_Version() AS postgis_version",
            postgisVersion: "3.4.0"
          }
        },
        redis: { status: "healthy", latencyMs: 2 },
        cache: { status: "healthy", latencyMs: 1 },
        storage: {
          status: "healthy",
          latencyMs: 3,
          details: {
            provider: "MinIO/S3",
            buckets: ["uploads", "reports"]
          }
        },
        queue: {
          status: "healthy",
          latencyMs: 3,
          details: {
            uploadQueue: { active: 0, waiting: 0, completed: 10, failed: 0 },
            reportQueue: { active: 0, waiting: 0, completed: 5, failed: 0 }
          }
        }
      }
    })
  );
};

// Mirrors the authenticated GET /api/meta/health (viewer+): `{ data }` envelope, `details` stripped.
const handleGetMetaHealth: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (!hasMockRole(mockActor(req), "viewer")) {
    return res(ctx.status(403), ctx.json({ error: "Peran Anda tidak memiliki izin untuk tindakan ini" }));
  }
  return res(
    ctx.status(200),
    ctx.json({
      data: {
        status: "healthy",
        timestamp: new Date().toISOString(),
        uptime: 100,
        checks: {
          database: { status: "healthy", latencyMs: 4 },
          redis: { status: "healthy", latencyMs: 2 },
          cache: { status: "healthy", latencyMs: 1 },
          storage: { status: "healthy", latencyMs: 3 },
          queue: { status: "healthy", latencyMs: 3 }
        }
      }
    })
  );
};

const forbidden = (res: LegacyResponse, ctx: RestContext) => res(ctx.status(403), ctx.json({ error: "Peran Anda tidak memiliki izin untuk tindakan ini" }));

function findWorkflow(identifier: string) {
  return approvalsStore.find((item) => item.id === identifier || item.uploadId === identifier);
}

function invalidTransition(res: LegacyResponse, ctx: RestContext, status: MockApprovalStatus) {
  return res(ctx.status(409), ctx.json({ error: `Transisi persetujuan dari status ${status} tidak valid` }));
}

const handleListApprovals: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "operator")) return forbidden(res, ctx);
  const status = req.url.searchParams.get("status");
  const period = req.url.searchParams.get("period");
  const page = Math.max(Number(req.url.searchParams.get("page") ?? "1") || 1, 1);
  const pageSize = Math.min(Math.max(Number(req.url.searchParams.get("pageSize") ?? "50") || 50, 1), 200);
  const filtered = approvalsStore
    .filter((item) => !status || item.status === status)
    .filter((item) => !period || item.period === period)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return res(
    ctx.status(200),
    ctx.json({ data: filtered.slice((page - 1) * pageSize, page * pageSize).map((item) => ({ ...toWorkflow(item), ...namedPeople(item), upload: item.upload })), total: filtered.length, page, pageSize })
  );
};

const handleGetApproval: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (!hasMockRole(mockActor(req), "viewer")) return forbidden(res, ctx);
  const workflow = findWorkflow(String(req.params.workflowId));
  if (!workflow) return res(ctx.status(404), ctx.json({ error: "Alur persetujuan tidak ditemukan" }));
  return res(ctx.status(200), ctx.json({ data: toWorkflow(workflow) }));
};

const handleSubmitApproval: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "operator")) return forbidden(res, ctx);
  const uploadId = String(req.params.uploadId);
  const body = (await req.json().catch(() => ({}))) as { period?: string };
  let workflow = approvalsStore.find((item) => item.uploadId === uploadId);
  const upload = uploadsStore.find((item) => item.id === uploadId);
  if (!workflow && !upload) return res(ctx.status(404), ctx.json({ error: "Unggahan tidak ditemukan" }));
  if (upload && upload.status !== "persisted") return res(ctx.status(409), ctx.json({ error: "Unggahan belum siap diajukan untuk persetujuan" }));
  const period = workflow?.period ?? body.period ?? stagedRowsStore.get(uploadId)?.[0]?.period?.slice(0, 7) ?? null;
  if (period && isPeriodLockedMock(period)) return lockedPeriodResponse(res, ctx, [period]);
  if (workflow && workflow.status !== "draft") return invalidTransition(res, ctx, workflow.status);
  const now = nowIso();
  if (!workflow) {
    workflow = {
      id: crypto.randomUUID(),
      uploadId,
      period,
      status: "draft",
      submittedBy: null,
      submittedAt: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNotes: null,
      approvedBy: null,
      approvedAt: null,
      publishedBy: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
      upload: {
        filename: upload?.filename ?? null,
        createdBy: actor.name,
        rowCount: stagedRowsStore.get(uploadId)?.length ?? null,
        confirmedAt: now
      }
    };
    approvalsStore.unshift(workflow);
  }
  Object.assign(workflow, { status: "under_review", period, submittedBy: actor.sub, submittedByName: actor.name, submittedAt: now, updatedAt: now });
  return res(ctx.status(200), ctx.json({ data: toWorkflow(workflow) }));
};

function workflowAction(
  minimum: MockActor["role"],
  apply: (workflow: MockApprovalWorkflow, actor: MockActor, body: Record<string, unknown>) => MockApprovalStatus | "reject-unreviewed" | null
): ResponseResolver<RestRequest, RestContext> {
  return async (req, res, ctx) => {
    const actor = mockActor(req);
    if (!hasMockRole(actor, minimum)) return forbidden(res, ctx);
    const workflow = findWorkflow(String(req.params.workflowId));
    if (!workflow) return res(ctx.status(404), ctx.json({ error: "Alur persetujuan tidak ditemukan" }));
    if (isPeriodLockedMock(workflow.period)) return lockedPeriodResponse(res, ctx, [String(workflow.period)]);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const outcome = apply(workflow, actor, body);
    if (outcome === "reject-unreviewed") {
      return res(ctx.status(409), ctx.json({ error: "Alur persetujuan harus ditinjau sebelum disetujui" }));
    }
    if (outcome === null) return invalidTransition(res, ctx, workflow.status);
    workflow.status = outcome;
    workflow.updatedAt = nowIso();
    return res(ctx.status(200), ctx.json({ data: toWorkflow(workflow) }));
  };
}

const handleReviewApproval = workflowAction("operator", (workflow, actor, body) => {
  if (workflow.status !== "under_review") return null;
  workflow.reviewedBy = actor.sub;
  workflow.reviewedAt = nowIso();
  if (typeof body.notes === "string") workflow.reviewNotes = body.notes;
  return "under_review";
});

const handleApproveApproval = workflowAction("admin", (workflow, actor) => {
  if (workflow.status !== "under_review") return null;
  if (!workflow.reviewedAt) return "reject-unreviewed";
  workflow.approvedBy = actor.sub;
  workflow.approvedAt = nowIso();
  return "approved";
});

const handlePublishApproval = workflowAction("admin", (workflow, actor) => {
  if (workflow.status !== "approved") return null;
  workflow.publishedBy = actor.sub;
  workflow.publishedAt = nowIso();
  return "published";
});

const handleListPeriodLocks: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (!hasMockRole(mockActor(req), "viewer")) return forbidden(res, ctx);
  return res(ctx.status(200), ctx.json({ data: [...locksStore].sort((left, right) => right.period.localeCompare(left.period)) }));
};

const handleLockPeriod: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "admin")) return forbidden(res, ctx);
  const period = String(req.params.period);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return res(ctx.status(400), ctx.json({ error: "Periode fiskal harus berformat YYYY-MM" }));
  if (isPeriodLockedMock(period)) return res(ctx.status(409), ctx.json({ error: `Periode ${period} sudah dikunci.` }));
  const body = (await req.json().catch(() => ({}))) as { reason?: string };
  const lock: MockPeriodLock = { period, lockedAt: nowIso(), lockedBy: actor.sub, reason: body.reason ?? null };
  locksStore.push(lock);
  return res(ctx.status(200), ctx.json({ data: lock }));
};

const handleUnlockPeriod: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "admin")) return forbidden(res, ctx);
  const period = String(req.params.period);
  const index = locksStore.findIndex((lock) => lock.period === period);
  if (index < 0) return res(ctx.status(404), ctx.json({ error: `Periode ${period} tidak terkunci.` }));
  locksStore.splice(index, 1);
  return res(ctx.status(200), ctx.json({ data: { period, unlockedBy: actor.sub, unlockedAt: nowIso() } }));
};

const approvalHandlers = ["/api", "/api/v1"].flatMap((prefix) => [
  rest.get(`${prefix}/approvals`, handleListApprovals),
  rest.get(`${prefix}/approvals/periods/locks`, handleListPeriodLocks),
  rest.post(`${prefix}/approvals/periods/:period/lock`, handleLockPeriod),
  rest.post(`${prefix}/approvals/periods/:period/unlock`, handleUnlockPeriod),
  rest.post(`${prefix}/approvals/uploads/:uploadId/submit`, handleSubmitApproval),
  rest.post(`${prefix}/approvals/uploads/:workflowId/review`, handleReviewApproval),
  rest.post(`${prefix}/approvals/uploads/:workflowId/approve`, handleApproveApproval),
  rest.post(`${prefix}/approvals/uploads/:workflowId/publish`, handlePublishApproval),
  rest.get(`${prefix}/approvals/uploads/:workflowId`, handleGetApproval)
]);

export const handlers = [
  ...approvalHandlers,
  ...reportTemplateHandlers,
  ...authHandlers,
  ...userHandlers,
  ...fiscalRuleHandlers,
  ...inboxHandlers,
  ...reportScheduleHandlers(addScheduledReport),
  ...savedViewHandlers,
  ...failedWorkHandlers,
  ...integrationHandlers,
  // Regions
  rest.get("/api/regions", handleGetRegions),
  rest.get("/api/v1/regions", handleGetRegions),

  // Periods
  rest.get("/api/geo/periods", handleGetPeriods),
  rest.get("/api/v1/geo/periods", handleGetPeriods),
  rest.get("/api/meta/freshness", handleGetFreshness),
  rest.get("/api/v1/meta/freshness", handleGetFreshness),
  rest.get("/api/meta/health", handleGetMetaHealth),
  rest.get("/api/v1/meta/health", handleGetMetaHealth),

  // Choropleth
  rest.get("/api/geo/choropleth", handleGetChoropleth),
  rest.get("/api/v1/geo/choropleth", handleGetChoropleth),


  // Audit logs
  ...["/api", "/api/v1"].map((prefix) => rest.get(`${prefix}/audit-logs/export`, handleExportAuditLogs)),
  ...["/api", "/api/v1"].map((prefix) => rest.get(`${prefix}/audit-logs`, handleGetAuditLogs)),

  // Uploads
  rest.post("/api/uploads", handlePostUploads),
  rest.post("/api/v1/uploads", handlePostUploads),
  rest.get("/api/uploads", handleGetUploads),
  rest.get("/api/v1/uploads", handleGetUploads),
  rest.get("/api/uploads/template", handleGetUploadTemplate),
  rest.get("/api/v1/uploads/template", handleGetUploadTemplate),
  ...["/api", "/api/v1"].map((prefix) => rest.get(`${prefix}/uploads/:id/file`, handleGetUploadFile)),
  rest.get("/api/uploads/:id", handleGetUploadById),
  rest.get("/api/v1/uploads/:id", handleGetUploadById),
  rest.get("/api/uploads/:id/rows", handleGetUploadRows),
  rest.get("/api/v1/uploads/:id/rows", handleGetUploadRows),
  rest.patch("/api/uploads/:id/rows/:rowId", handlePatchUploadRow),
  rest.patch("/api/v1/uploads/:id/rows/:rowId", handlePatchUploadRow),
  rest.post("/api/uploads/:id/confirm", handleConfirmUpload),
  rest.post("/api/v1/uploads/:id/confirm", handleConfirmUpload),
  rest.post("/api/uploads/:id/cancel", handleCancelUpload),
  rest.post("/api/v1/uploads/:id/cancel", handleCancelUpload),

  // Aliases & Reporting Matrix
  rest.get("/api/region-aliases", handleGetRegionAliases),
  rest.get("/api/v1/region-aliases", handleGetRegionAliases),
  rest.post("/api/region-aliases", handlePostRegionAliases),
  rest.post("/api/v1/region-aliases", handlePostRegionAliases),
  ...["/api", "/api/v1"].map((prefix) => rest.patch(`${prefix}/region-aliases/:aliasId`, handlePatchRegionAlias)),
  ...["/api", "/api/v1"].map((prefix) => rest.delete(`${prefix}/region-aliases/:aliasId`, handleDeleteRegionAlias)),
  rest.get("/api/analytics/overview", handleGetAnalyticsOverview),
  rest.get("/api/v1/analytics/overview", handleGetAnalyticsOverview),
  rest.get("/api/analytics/targets", handleGetAnalyticsTargets),
  rest.get("/api/v1/analytics/targets", handleGetAnalyticsTargets),
  rest.post("/api/analytics/targets", handlePostAnalyticsTargets),
  rest.post("/api/v1/analytics/targets", handlePostAnalyticsTargets),
  rest.get("/api/analytics/reporting-matrix/:regionId/:period", handleGetReportingMatrix),
  rest.get("/api/v1/analytics/reporting-matrix/:regionId/:period", handleGetReportingMatrix),
  rest.put("/api/analytics/reporting-matrix/:regionId/:period/note", handlePutReportingNote),
  rest.put("/api/v1/analytics/reporting-matrix/:regionId/:period/note", handlePutReportingNote),
  rest.delete("/api/analytics/reporting-matrix/:regionId/:period/note", handleDeleteReportingNote),
  rest.delete("/api/v1/analytics/reporting-matrix/:regionId/:period/note", handleDeleteReportingNote),

  // Saved views (per user)
  rest.get("/api/me", handleGetMe),
  rest.get("/api/v1/me", handleGetMe),

  // Reports
  rest.post("/api/reports/export", handlePostReportExport),
  rest.post("/api/v1/reports/export", handlePostReportExport),
  rest.get("/api/reports", handleGetReports),
  rest.get("/api/v1/reports", handleGetReports),
  rest.post("/api/reports/:id/repeat", handleRepeatReport),
  rest.post("/api/v1/reports/:id/repeat", handleRepeatReport),
  rest.get("/api/reports/:id/file", handleGetReportFile),
  rest.get("/api/v1/reports/:id/file", handleGetReportFile),
  rest.get("/api/reports/:id", handleGetReportById),
  rest.get("/api/v1/reports/:id", handleGetReportById),

  // Health
  rest.get("/healthz", handleGetHealthz),
  rest.get("/api/healthz", handleGetHealthz),
  rest.get("/api/v1/healthz", handleGetHealthz),

  ...["/api", "/api/v1"].flatMap((prefix) => [
    rest.get(`${prefix}/geo/boundaries`, handleGetBoundaries),
    rest.get(`${prefix}/analytics/forecast`, handleGetForecast),
    rest.get(`${prefix}/defisitwatch/watchlist`, handleGetWatchlist),
    rest.get(`${prefix}/rankfin/league`, handleGetLeague)
  ])
];
