import { http, HttpResponse } from "msw";
import { addMonths, isAfter, isBefore } from "date-fns";

import { SAVED_VIEW_NAME_MAX_LENGTH, SAVED_VIEW_PARAM_KEYS } from "../lib/saved-views";

import { getRegionGeometry } from "./data/regions";
import {
  allRegions,
  getScenarioDataset,
  getPaymentsByPeriod,
  getPaymentsByRegion,
  getPeriods,
  type PaymentRecord
} from "./data/scenarios";
import { reportTemplateHandlers } from "./report-template-handlers";
import { buildQuantileLegend, classifyQuantile } from "./utils/math";
import {
  buildAnalyticsOverview,
  buildAnalyticsRankings,
  deleteReportingNote,
  getReportingNote,
  listTargets,
  parseOverviewParams,
  parseRankingParams,
  upsertReportingNote,
  upsertTarget
} from "./data/analytics";
import {
  getRanking,
  getSurplusDeficit,
  getAlerts,
  getLeague,
  getBadges,
  getWatchlist,
  getRegionDetail
} from "./data/fiscal";

import type { RegionLevel } from "../types/region";
import type { SavedView, SavedViewPage } from "../types/saved-view";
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
  status: "queued" | "processing" | "parsing" | "awaiting_confirmation" | "parsed" | "persisted" | "cancelled" | "failed";
  errorCount: number;
  createdAt: string;
  objectUrl: string | null;
  shaKey: string;
  errors?: UploadErrorDetail[];
}

interface StagedMockRow {
  id: string;
  rowNumber: number;
  revision: number;
  /** Resolved mock region (regency by code, else province by name); `null` = unresolved. */
  regionId: string | null;
  regionCode: string;
  regionName: string;
  province: string;
  period: string;
  grossAmount: number;
  shareAmount: number;
  netAmount: number;
  targetAmount: number | null;
  source: string;
  findings: Array<{ id: string; severity: "error" | "warning"; message: string; column?: string }>;
}

interface ReportJobItem {
  id: string;
  regionId: string;
  periodFrom: string;
  periodTo: string;
  type: "pdf" | "excel";
  status: "queued" | "processing" | "completed" | "failed";
  downloadUrl: string | null;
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
const regionSummaryCache = new Map<string, { lastUpdated: string; reportUrl: string }>();

type MockApprovalStatus = "draft" | "under_review" | "approved" | "published";

interface MockApprovalWorkflow {
  id: string;
  uploadId: string;
  period: string | null;
  status: MockApprovalStatus;
  submittedBy: string | null;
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
      upload: { filename: "laporan-jatim-2024-08.xlsx", createdBy: "operator-demo", rowCount: 38, confirmedAt: createdAt }
    }
  ];
}

/** In-memory approval workflows; state machine mirrors `approval-service.ts`. */
const approvalsStore: MockApprovalWorkflow[] = seedApprovals();
/** In-memory fiscal period locks (YYYY-MM). */
const locksStore: MockPeriodLock[] = [];

function nowIso() {
  return new Date().toISOString();
}

interface MockActor {
  sub: string;
  role: "public" | "viewer" | "operator" | "admin";
}

/**
 * MSW mode only decodes the bearer token (no signature check). Without a token
 * it mirrors the server's AUTH_DISABLED dev identity so local previews keep working.
 */
function mockActor(req: RestRequest): MockActor {
  const header = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1];
  const payloadPart = token?.split(".")[1];
  if (!payloadPart) return { sub: "dev-user", role: "admin" };
  try {
    const normalized = payloadPart.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payloadPart.length / 4) * 4, "=");
    const payload = JSON.parse(atob(normalized)) as { sub?: unknown; role?: unknown };
    const role = payload.role === "viewer" || payload.role === "operator" || payload.role === "admin" ? payload.role : "public";
    return { sub: typeof payload.sub === "string" && payload.sub ? payload.sub : "anonymous", role };
  } catch {
    return { sub: "anonymous", role: "public" };
  }
}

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

/** In-memory `user_region_scopes`, keyed by decoded token `sub`. Seeded with one scoped operator for demos/e2e. */
const scopesStore = new Map<string, string[]>([["operator-jatim", ["prov-35"]]]);
const scopeLastSeen = new Map<string, string>();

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

function mockRegionRef(regionId: string) {
  const region = allRegions.find((item) => item.id === regionId);
  return { regionId, name: region?.name ?? regionId, level: region?.level === "province" ? 1 : 2 };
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

function periodToDate(period: string) {
  if (!period) return null;
  const [year, month] = period.split("-");
  if (!year || !month) return null;
  return new Date(`${year}-${month}-01T00:00:00Z`);
}

function computeCentroid(coordinates: number[][][]) {
  const allPoints = coordinates[0];
  const total = allPoints.reduce(
    (acc, [lng, lat]) => {
      acc.lng += lng;
      acc.lat += lat;
      return acc;
    },
    { lat: 0, lng: 0 }
  );
  const count = allPoints.length || 1;
  return [total.lng / count, total.lat / count] as [number, number];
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
      job.downloadUrl = `https://storage.petakeu.local/reports/${job.id}.${job.type === "pdf" ? "pdf" : "xlsx"}`;
      job.updatedAt = nowIso();
      job.expiresAt = new Date(Date.now() + 3600_000).toISOString();
    }
    if (job.status === "processing" && age > 1000) {
      job.status = "completed";
      job.downloadUrl = `https://storage.petakeu.local/reports/${job.id}.${job.type === "pdf" ? "pdf" : "xlsx"}`;
      job.updatedAt = nowIso();
      job.expiresAt = new Date(Date.now() + 3600_000).toISOString();
    }
    if (job.status === "completed" && job.expiresAt && new Date(job.expiresAt).getTime() < now) {
      job.downloadUrl = null;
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

function toClassLabel(quantileIndex: number) {
  return `Kelas ${quantileIndex + 1}`;
}

function buildSummary(records: PaymentRecord[], regionId: string, from?: string | null, to?: string | null) {
  const fromDate = from ? periodToDate(from) : null;
  const toDate = to ? periodToDate(to) : null;

  const filtered = records.filter((record) => {
    const recordDate = periodToDate(record.period);
    if (!recordDate) return false;
    if (fromDate && isBefore(recordDate, fromDate)) return false;
    if (toDate) {
      const endExclusive = addMonths(toDate, 1);
      if (!isBefore(recordDate, endExclusive)) {
        return false;
      }
    }
    return true;
  });

  const monthlyBreakdown = filtered
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((record) => {
      const cut = record.amount * 0.15;
      return {
        period: record.period,
        amount: record.amount,
        cut15Amount: cut,
        netAmount: record.amount - cut
      };
    });

  const trend = monthlyBreakdown.slice(-12).map((row) => ({ period: row.period, amount: row.amount }));
  const totalAmount = monthlyBreakdown.reduce((acc, row) => acc + row.amount, 0);
  const cut15Amount = totalAmount * 0.15;
  const netAmount = totalAmount - cut15Amount;

  return {
    totalAmount,
    cut15Amount,
    netAmount,
    trend,
    monthlyBreakdown
  };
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
  return res(ctx.status(200), ctx.json({ data: getPeriods(dataset).slice().reverse() }));
};

// Mirrors GET /api/meta/freshness. Until an upload is confirmed in this session, the
// scenario's data is treated as loaded on the 1st of the month after its latest period.
let freshnessOverride: { dataAsOf: string; lastUploadId: string } | null = null;

const handleGetFreshness: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const periods = getPeriods(getScenarioDataset(getScenarioKey(req)));
  const latest = periods[periods.length - 1];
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

const handleGetChoropleth: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (window.sessionStorage.getItem("petakeu.mock-fail") === "choropleth") {
    return res(ctx.status(500), ctx.json({ error: "Terjadi kesalahan pada server" }));
  }
  const scenarioKey = getScenarioKey(req);
  const dataset = getScenarioDataset(scenarioKey);
  const period = req.url.searchParams.get("period") ?? dataset.defaultPeriod;
  const levelParam = req.url.searchParams.get("level");
  const parentParam = req.url.searchParams.get("parent");
  const isPublic = isPublicRequest(req);

  let records = getPaymentsByPeriod(dataset, period);
  if (parentParam) {
    const matchingRegionIds = new Set(
      allRegions
        .filter((r) => r.parentId === parentParam || r.id === parentParam || r.code === parentParam)
        .map((r) => r.id)
    );
    if (matchingRegionIds.size > 0) {
      records = records.filter((rec) => matchingRegionIds.has(rec.regionId));
    }
  }

  const warnings = [...(dataset.warnings ?? [])];
  const legendSource = records.map((item) => item.amount);
  const legendEdges = legendSource.length ? buildQuantileLegend(legendSource) : [];

  const features = records
    .map((record) => {
      const region = allRegions.find((item) => item.id === record.regionId);
      if (!region) {
        return null;
      }
      if (levelParam && region.level !== (levelParam === "1" ? "province" : "regency")) {
        // level filter
      }
      const geometry = getRegionGeometry(record.regionId);
      if (!geometry) {
        const warningMessage = `${region.name} tidak memiliki boundary, data tidak tampil di peta.`;
        if (!warnings.includes(warningMessage)) {
          warnings.push(warningMessage);
        }
        return null;
      }
      const centroid = computeCentroid(geometry.geometry.coordinates as number[][][]);
      const classIndex = classifyQuantile(record.amount, legendEdges);

      const baseProperties = {
        regionId: record.regionId,
        name: region.name,
        centroid,
        classIndex,
        classLabel: toClassLabel(classIndex)
      };

      if (isPublic) {
        return {
          type: "Feature" as const,
          id: record.regionId,
          geometry: geometry.geometry,
          properties: baseProperties
        };
      }

      const sparkRecords = getPaymentsByRegion(dataset, record.regionId)
        .sort((a, b) => a.period.localeCompare(b.period))
        .slice(-6);

      return {
        type: "Feature" as const,
        id: record.regionId,
        geometry: geometry.geometry,
        properties: {
          ...baseProperties,
          value: record.amount,
          // Same field the server sends (`normalizedValue` = regional share / potongan).
          normalizedValue: record.amount * 0.15,
          sparkline: sparkRecords.map((item) => item.amount)
        }
      };
    })
    .filter(Boolean);

  // Server `LegendDefinition` shape (geo-service.ts); public mode carries labels only, no rupiah bounds.
  const legendLabels = legendEdges.map((_edge, index) => `Kelas ${index + 1}`);
  const legendResponse = isPublic
    ? { method: "quantile" as const, bins: [], labels: legendLabels, ranges: legendLabels.map((label) => ({ label })) }
    : {
        method: "quantile" as const,
        bins: legendEdges,
        labels: legendLabels,
        ranges: legendEdges.map((max, index) => ({
          min: index === 0 ? Math.min(...legendSource) : legendEdges[index - 1],
          max,
          label: legendLabels[index]
        }))
      };

  return res(
    ctx.status(200),
    ctx.set("X-Cache", "HIT"),
    ctx.json({
      type: "FeatureCollection",
      features,
      metadata: {
        period,
        legend: legendResponse,
        classification: "quantile" as const,
        warnings,
        scenario: scenarioKey,
        public: isPublic
      }
    })
  );
};

const handleGetRegionSummary: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const scenarioKey = getScenarioKey(req);
  const dataset = getScenarioDataset(scenarioKey);
  const { id } = req.params as { id: string };
  const from = req.url.searchParams.get("from");
  const to = req.url.searchParams.get("to");
  const isPublic = isPublicRequest(req);

  let region = allRegions.find((item) => item.id === id || item.code === id);
  if (!region && (id === "3301" || id === "3302")) {
    region = {
      id: id,
      code: id,
      name: id === "3301" ? "Cilacap" : "Banyumas",
      level: "regency",
      parentId: "prov-33"
    };
  }

  if (!region) {
    return res(ctx.status(404), ctx.json({ error: "Wilayah tidak ditemukan" }));
  }

  if (isPublic) {
    return res(
      ctx.status(200),
      ctx.json({
        region,
        lastUpdated: nowIso(),
        public: true,
        message: "Data detail tidak tersedia untuk mode publik."
      })
    );
  }

  const fromDate = from ? periodToDate(from) : null;
  const toDate = to ? periodToDate(to) : null;
  if ((from && !fromDate) || (to && !toDate)) {
    return res(ctx.status(400), ctx.json({ error: "Format periode tidak valid" }));
  }
  if (fromDate && toDate && isAfter(fromDate, toDate)) {
    return res(ctx.status(400), ctx.json({ error: "Rentang periode tidak valid" }));
  }

  let regionPayments = getPaymentsByRegion(dataset, id);
  if (!regionPayments.length && (id === "3301" || id === "3302")) {
    // Generate simulated payments for test regions
    const periods = ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06", "2024-07", "2024-08", "2024-09", "2024-10", "2024-11", "2024-12", "2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06", "2025-07", "2025-08"];
    regionPayments = periods.map((p) => ({
      regionId: id,
      period: p,
      amount: 1500000000
    }));
  }

  if (!regionPayments.length) {
    return res(ctx.status(404), ctx.json({ error: "Data tidak ditemukan" }));
  }

  const summary = buildSummary(regionPayments, id, from, to);

  const cacheKey = `${scenarioKey}:${id}:${from ?? ""}:${to ?? ""}`;
  let cachedEntry = regionSummaryCache.get(cacheKey);
  if (!cachedEntry) {
    cachedEntry = {
      lastUpdated: nowIso(),
      reportUrl: `https://storage.petakeu.local/reports/${id}-${Date.now()}.pdf`
    };
    regionSummaryCache.set(cacheKey, cachedEntry);
  }

  return res(
    ctx.status(200),
    ctx.set("X-Cache", "HIT"),
    ctx.json({
      region,
      ...summary,
      lastUpdated: cachedEntry.lastUpdated,
      reportUrl: cachedEntry.reportUrl
    })
  );
};

const handlePostUploads: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  regionSummaryCache.clear();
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
    return res(ctx.status(202), ctx.json({ uploadId: crypto.randomUUID(), upload_id: crypto.randomUUID() }));
  }

  const shaKey = await computeFileHash(file);
  if (uploadHashes.has(shaKey)) {
    return res(ctx.status(409), ctx.json({ error: "Berkas yang sama sudah pernah diunggah" }));
  }

  const uploadId = crypto.randomUUID();
  const hasErrors = file.name.toLowerCase().includes("error");
  const errors: UploadErrorDetail[] | undefined = hasErrors
    ? [
        { row: 12, column: "setoran", message: "Nilai negatif tidak diperbolehkan" },
        { row: 25, column: "periode", message: "Format periode tidak valid" }
      ]
    : undefined;

  const uploader = mockActor(req).sub;
  scopeLastSeen.set(uploader, nowIso());
  uploadsStore.unshift({
    id: uploadId,
    filename: file.name,
    createdBy: uploader,
    status: "queued",
    errorCount: errors?.length ?? 0,
    createdAt: nowIso(),
    objectUrl: null,
    shaKey,
    errors
  });
  stagedRowsStore.set(uploadId, [
    {
      id: `${uploadId}-row-1`,
      rowNumber: 2,
      revision: 0,
      regionId: mockRowRegionId("3301", "Jawa Tengah"),
      regionCode: "3301",
      regionName: "Cilacap",
      province: "Jawa Tengah",
      period: "2024-09",
      grossAmount: 1500000000,
      shareAmount: 225000000,
      netAmount: 1275000000,
      targetAmount: 1600000000,
      source: "PAD",
      findings: hasErrors ? [{ id: `${uploadId}-finding-1`, severity: "error", column: "setoran", message: "Nilai negatif tidak diperbolehkan" }] : []
    }
  ]);
  uploadHashes.set(shaKey, uploadId);

  return res(ctx.status(202), ctx.json({ uploadId, upload_id: uploadId }));
};

/** `summary.periodRange` of a mock upload, derived from its staged rows (mirrors server `UploadSummary`). */
function mockUploadSummary(uploadId: string) {
  const rows = stagedRowsStore.get(uploadId) ?? [];
  const periods = rows
    .map((row) => row.period)
    .filter((period): period is string => typeof period === "string" && period !== "")
    .sort();
  return {
    totalRows: rows.length,
    validRows: rows.filter((row) => !row.findings.some((finding) => finding.severity === "error")).length,
    totalAmount: rows.reduce((sum, row) => sum + (row.grossAmount ?? 0), 0),
    periodRange: periods.length ? { from: periods[0], to: periods[periods.length - 1] } : {}
  };
}

const handleGetUploads: ResponseResolver<RestRequest, RestContext> = (_req, res, ctx) => {
  updateUploadStatuses();
  const enriched = uploadsStore.map((upload) => ({
    uploadId: upload.id,
    filename: upload.filename,
    createdBy: upload.createdBy ?? null,
    summary: mockUploadSummary(upload.id),
    status: upload.status,
    errorCount: upload.errorCount,
    createdAt: upload.createdAt,
    fileUrl: upload.objectUrl,
    errors: upload.errors,
    approval: uploadApprovalRef(upload.id)
  }));
  return res(ctx.status(200), ctx.json({ data: enriched }));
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
  if (id === "template") {
    return res(ctx.status(200), ctx.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), ctx.body("kode_bps,nama_wilayah,periode,nominal,sumber\n"));
  }
  const upload = uploadsStore.find((item) => item.id === id);
  if (!upload) return res(ctx.status(404), ctx.json({ error: "Unggahan tidak ditemukan" }));
  return res(ctx.status(200), ctx.json({ data: { uploadId: upload.id, filename: upload.filename, status: upload.status, createdAt: upload.createdAt, updatedAt: upload.createdAt, errorCount: upload.errorCount, approval: uploadApprovalRef(upload.id) } }));
};

const handleGetUploadRows: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const { id } = req.params as { id: string };
  const rows = stagedRowsStore.get(id);
  if (!rows) return res(ctx.status(404), ctx.json({ error: "Baris unggahan tidak ditemukan" }));
  const page = Math.max(Number(req.url.searchParams.get("page") ?? "1"), 1);
  const pageSize = Math.max(Number(req.url.searchParams.get("pageSize") ?? "25"), 1);
  return res(ctx.status(200), ctx.json({ data: rows.slice((page - 1) * pageSize, page * pageSize), meta: { page, pageSize, total: rows.length, totalPages: Math.ceil(rows.length / pageSize) || 1 } }));
};

const handlePatchUploadRow: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const { id, rowId } = req.params as { id: string; rowId: string };
  const row = stagedRowsStore.get(id)?.find((item) => item.id === rowId);
  if (!row) return res(ctx.status(404), ctx.json({ error: "Baris unggahan tidak ditemukan" }));
  const patch = (await req.json()) as Partial<StagedMockRow> & { codeBps?: string };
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
  Object.assign(row, patch, { revision: row.revision + 1, findings: [] });
  return res(ctx.status(200), ctx.json({ data: row }));
};

const handleConfirmUpload: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  regionSummaryCache.clear();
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
  upload.status = "persisted";
  freshnessOverride = { dataAsOf: new Date().toISOString(), lastUploadId: id };
  return res(ctx.status(200), ctx.json({ data: { uploadId: id, status: "persisted", persistedRows: stagedRowsStore.get(id)?.length ?? 0 } }));
};

const handleCancelUpload: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const { id } = req.params as { id: string };
  const upload = uploadsStore.find((item) => item.id === id);
  if (!upload) return res(ctx.status(404), ctx.json({ error: "Unggahan tidak ditemukan" }));
  upload.status = "cancelled";
  return res(ctx.status(200), ctx.json({ data: { uploadId: id, status: "cancelled" } }));
};

const handleGetUploadTemplate: ResponseResolver<RestRequest, RestContext> = (_req, res, ctx) => {
  return res(
    ctx.status(200),
    ctx.set("Content-Type", "text/csv"),
    ctx.set("Content-Disposition", 'attachment; filename="template_laporan_petakeu.csv"'),
    ctx.body("kode_bps,nama_wilayah,periode,nominal,sumber\n3301,Cilacap,2024-09,1500000000,PAD\n")
  );
};

// ---------------------------------------------------------------------------
// Region aliases (mirrors server: GET viewer+, POST operator+, PATCH/DELETE admin; DELETE = soft deactivate)
// ---------------------------------------------------------------------------

interface MockRegionAlias {
  aliasId: string;
  alias: string;
  normalizedAlias: string;
  regionId: string;
  regionName: string;
  active: boolean;
  updatedAt: string;
}

function normalizeMockAlias(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function mockAlias(aliasId: string, alias: string, regionId: string, active: boolean, updatedAt: string): MockRegionAlias {
  return { aliasId, alias, normalizedAlias: normalizeMockAlias(alias), regionId, regionName: mockRegionRef(regionId).name, active, updatedAt };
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
    .sort((a, b) => a.normalizedAlias.localeCompare(b.normalizedAlias));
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
  const forbidden = forbiddenUnlessAdmin(req, res, ctx);
  if (forbidden) return forbidden;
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
  const forbidden = forbiddenUnlessAdmin(req, res, ctx);
  if (forbidden) return forbidden;
  const item = aliasesStore.find((candidate) => candidate.aliasId === String(req.params.aliasId));
  if (!item) return res(ctx.status(404), ctx.json({ error: "Alias wilayah tidak ditemukan" }));
  item.active = false;
  item.updatedAt = new Date().toISOString();
  return res(ctx.status(200), ctx.json({ data: item }));
};

const handleGetReportingMatrix: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const { regionId, period } = req.params as { regionId: string; period: string };
  return res(
    ctx.status(200),
    ctx.json({
      data: {
        regionId,
        period,
        grossAmount: 1500000000,
        shareAmount: 225000000,
        netAmount: 1275000000,
        targetAmount: 1600000000,
        importFilename: "laporan-demo.xlsx",
        importedBy: "Operator Demo",
        importedAt: nowIso(),
        validationFindings: [],
        note: getReportingNote(regionId, period)
      }
    })
  );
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
        role: actor.role,
        scope: { unrestricted: scope.unrestricted, regionIds: [...scope.regionIds], regions: assigned.map(mockRegionRef) }
      }
    })
  );
};

function forbiddenUnlessAdmin(req: RestRequest, res: LegacyResponse, ctx: RestContext) {
  return mockActor(req).role === "admin" ? null : res(ctx.status(403), ctx.json({ error: "Peran Anda tidak memiliki izin untuk tindakan ini" }));
}

const handleListRegionScopes: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const forbidden = forbiddenUnlessAdmin(req, res, ctx);
  if (forbidden) return forbidden;
  // Same heuristic as the server: scope rows ∪ upload creators (∪ audit activity).
  const subs = new Set<string>([
    ...scopesStore.keys(),
    ...uploadsStore.map((upload) => upload.createdBy).filter((sub): sub is string => Boolean(sub)),
    ...approvalsStore.map((workflow) => workflow.upload.createdBy).filter((sub): sub is string => Boolean(sub))
  ]);
  const data = [...subs].sort().map((userSub) => {
    const regions = (scopesStore.get(userSub) ?? []).map(mockRegionRef);
    return { userSub, scoped: regions.length > 0, lastSeenAt: scopeLastSeen.get(userSub) ?? null, regions };
  });
  return res(ctx.status(200), ctx.json({ data }));
};

const handleGetRegionScopes: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const forbidden = forbiddenUnlessAdmin(req, res, ctx);
  if (forbidden) return forbidden;
  const { userSub } = req.params as { userSub: string };
  return res(ctx.status(200), ctx.json({ data: { userSub, regions: (scopesStore.get(userSub) ?? []).map(mockRegionRef) } }));
};

const handlePutRegionScopes: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const forbidden = forbiddenUnlessAdmin(req, res, ctx);
  if (forbidden) return forbidden;
  const { userSub } = req.params as { userSub: string };
  const body = (await req.json().catch(() => ({}))) as { regionIds?: unknown };
  const regionIds = body.regionIds;
  if (!Array.isArray(regionIds) || regionIds.length > 200 || !regionIds.every((id) => typeof id === "string")) {
    return res(ctx.status(400), ctx.json({ error: "Permintaan cakupan wilayah tidak valid" }));
  }
  const unknown = regionIds.filter((id) => !allRegions.some((region) => region.id === id));
  if (unknown.length > 0) {
    return res(ctx.status(400), ctx.json({ error: "Wilayah tidak ditemukan", details: { regionIds: unknown } }));
  }
  const unique = [...new Set(regionIds as string[])];
  if (unique.length === 0) scopesStore.delete(userSub);
  else scopesStore.set(userSub, unique);
  return res(ctx.status(200), ctx.json({ data: { userSub, regions: unique.map(mockRegionRef) } }));
};

const NOTE_PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** In-memory saved views keyed by the decoded token `sub` (mirrors `saved_views.user_sub`). */
const savedViewsStore = new Map<string, SavedView[]>();

const handleGetSavedViews: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "viewer")) return forbidden(res, ctx);
  const page = req.url.searchParams.get("page");
  const views = (savedViewsStore.get(actor.sub) ?? []).filter((view) => !page || view.page === page);
  return res(ctx.status(200), ctx.json({ data: views }));
};

const handlePostSavedView: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "viewer")) return forbidden(res, ctx);
  const body = (await req.json().catch(() => null)) as { page?: unknown; name?: unknown; params?: unknown } | null;
  const page = body?.page === "map" || body?.page === "analytics" ? (body.page as SavedViewPage) : null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const rawParams = body?.params && typeof body.params === "object" ? (body.params as Record<string, unknown>) : {};
  const allowed = page ? SAVED_VIEW_PARAM_KEYS[page] : [];
  const paramsValid = Object.entries(rawParams).every(([key, value]) => allowed.includes(key) && typeof value === "string");
  if (!page || name.length < 1 || name.length > SAVED_VIEW_NAME_MAX_LENGTH || !paramsValid) {
    return res(ctx.status(400), ctx.json({ error: "Permintaan tampilan tersimpan tidak valid" }));
  }
  const views = savedViewsStore.get(actor.sub) ?? [];
  if (views.some((view) => view.page === page && view.name === name)) {
    return res(ctx.status(409), ctx.json({ error: "Nama tampilan sudah digunakan" }));
  }
  const now = nowIso();
  const view: SavedView = { id: crypto.randomUUID(), page, name, params: rawParams as Record<string, string>, createdAt: now, updatedAt: now };
  savedViewsStore.set(actor.sub, [view, ...views]);
  return res(ctx.status(201), ctx.json({ data: view }));
};

const handleDeleteSavedView: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const actor = mockActor(req);
  if (!hasMockRole(actor, "viewer")) return forbidden(res, ctx);
  const views = savedViewsStore.get(actor.sub) ?? [];
  const remaining = views.filter((view) => view.id !== req.params.id);
  // Another user's view is simply not in this user's list: 404, like the server.
  if (remaining.length === views.length) return res(ctx.status(404), ctx.json({ error: "Tampilan tidak ditemukan" }));
  savedViewsStore.set(actor.sub, remaining);
  return res(ctx.status(204));
};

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

/** In-memory IRF alert events, seeded with one red event dated "today". */
interface MockRecentAlert {
  id: string;
  regionId: string;
  regionName: string;
  period: string;
  category: "red" | "orange";
  irf: number;
  reasons: string[];
  createdAt: string;
}

const alertsStore: MockRecentAlert[] = (() => {
  const region = allRegions.find((item) => item.id === "city-bandung") ?? allRegions.find((item) => item.level === "regency");
  if (!region) return [];
  return [
    {
      id: "alert-seed-1",
      regionId: region.id,
      regionName: region.name,
      period: getScenarioDataset("normal").defaultPeriod,
      category: "red",
      irf: 60,
      reasons: ["Setoran turun >50% dibanding rata-rata"],
      // Start of today: a reload must not make the same alert look new again.
      createdAt: new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
    }
  ];
})();

const handleGetRecentAlerts: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (!hasMockRole(mockActor(req), "viewer")) return res(ctx.status(403), ctx.json({ error: "Peran Anda tidak memiliki izin untuk tindakan ini" }));
  const since = req.url.searchParams.get("since");
  const sinceTime = since ? new Date(since).getTime() : Number.NaN;
  if (since && Number.isNaN(sinceTime)) return res(ctx.status(400), ctx.json({ error: "Parameter since harus berupa tanggal ISO 8601." }));
  const limit = Math.min(Math.max(Number(req.url.searchParams.get("limit") ?? "50") || 50, 1), 200);
  const data = alertsStore
    .filter((alert) => Number.isNaN(sinceTime) || new Date(alert.createdAt).getTime() > sinceTime)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, limit);
  return res(ctx.status(200), ctx.json({ data }));
};

const handleGetAnalyticsOverview: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const params = parseOverviewParams(req.url.searchParams, dataset);
  return res(ctx.status(200), ctx.json({ data: buildAnalyticsOverview(dataset, params) }));
};

const handleGetAnalyticsRankings: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const params = parseRankingParams(req.url.searchParams, dataset);
  return res(ctx.status(200), ctx.json({ data: buildAnalyticsRankings(dataset, params) }));
};

const handleGetAnalyticsTargets: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  const dataset = getScenarioDataset(getScenarioKey(req));
  const search = req.url.searchParams;
  const data = listTargets(dataset, {
    regionId: search.get("regionId") ?? undefined,
    period: search.get("period") ?? undefined,
    from: search.get("from") ?? undefined,
    to: search.get("to") ?? undefined,
    provinceIds: search.getAll("provinceIds").flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean)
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

const handlePostReportExport: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const body = (await req.json().catch(() => ({}))) as {
    period?: string;
    periodFrom?: string;
    periodTo?: string;
    regionIds?: string[];
    regionId?: string;
    format?: string;
    type?: string;
  };
  const format = (body.format ?? body.type ?? "").toLowerCase();
  const regionIds = body.regionIds ?? (body.regionId ? [body.regionId] : []);
  if (!regionIds.length || (format !== "pdf" && format !== "excel")) {
    return res(ctx.status(400), ctx.json({ error: "Data permintaan laporan tidak valid" }));
  }
  const jobId = crypto.randomUUID();
  const period = body.period ?? body.periodTo ?? body.periodFrom ?? "2025-08";
  const job: ReportJobItem = {
    id: jobId,
    regionId: regionIds[0] ?? "",
    periodFrom: body.periodFrom ?? period,
    periodTo: body.periodTo ?? period,
    type: format as "pdf" | "excel",
    status: "queued",
    downloadUrl: `https://storage.petakeu.local/reports/${jobId}.${format === "pdf" ? "pdf" : "xlsx"}`,
    requestedAt: nowIso(),
    updatedAt: nowIso(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    requestedBy: mockActor(req).sub
  };
  reportsStore.unshift(job);
  return res(
    ctx.status(201),
    ctx.json({
      data: {
        jobId,
        id: jobId,
        period,
        regionIds,
        format,
        type: format,
        status: "queued",
        downloadUrl: null,
        requestedAt: job.requestedAt,
        updatedAt: job.updatedAt,
        requestedBy: job.requestedBy,
        summary: {
          totalRegions: regionIds.length,
          totalsByRegion: regionIds.map((rid) => ({
            regionId: rid,
            regionName: `Wilayah ${rid}`,
            totalGross: 1500000000,
            totalNet: 1275000000
          })),
          totalNeto: regionIds.length * 1275000000,
          changePercentage: 5.2,
          topGainers: [],
          topDecliners: [],
          lastTwelveMonths: []
        }
      }
    })
  );
};

const handlePostReports: ResponseResolver<RestRequest, RestContext> = async (req, res, ctx) => {
  const body = (await req.json().catch(() => ({}))) as {
    regionId?: string;
    regionIds?: string[];
    periodFrom?: string;
    periodTo?: string;
    period?: string;
    type?: string;
    format?: string;
  };
  const format = (body.format ?? body.type ?? "").toLowerCase();
  const regionId = body.regionId ?? body.regionIds?.[0];
  const periodFrom = body.periodFrom ?? body.period;
  const periodTo = body.periodTo ?? body.period;

  if (!regionId || !periodFrom || !periodTo || (format !== "pdf" && format !== "excel")) {
    return res(ctx.status(400), ctx.json({ error: "Data permintaan tidak valid" }));
  }

  const jobId = crypto.randomUUID();
  const job: ReportJobItem = {
    id: jobId,
    regionId,
    periodFrom,
    periodTo,
    type: format as "pdf" | "excel",
    status: "queued",
    downloadUrl: `https://storage.petakeu.local/reports/${jobId}.${format === "pdf" ? "pdf" : "xlsx"}`,
    requestedAt: nowIso(),
    updatedAt: nowIso(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    requestedBy: mockActor(req).sub
  };
  reportsStore.unshift(job);

  return res(ctx.status(202), ctx.json({ job_id: jobId, jobId, data: { jobId, status: "queued" } }));
};

const handleGetReports: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  updateReportStatuses();
  const actor = mockActor(req);
  const statusFilter = req.url.searchParams.get("status");
  const limit = Math.min(Math.max(Number(req.url.searchParams.get("limit") ?? "100") || 100, 1), 100);
  const visible = reportsStore
    .filter((job) => canSeeReportJob(actor, job))
    .filter((job) => !statusFilter || job.status === statusFilter)
    .slice(0, limit);
  const data = visible.map((job) => ({
    jobId: job.id,
    id: job.id,
    status: job.status,
    downloadUrl: job.downloadUrl,
    regionId: job.regionId,
    regionIds: [job.regionId],
    periodFrom: job.periodFrom,
    periodTo: job.periodTo,
    period: job.periodTo,
    type: job.type,
    format: job.type,
    requestedAt: job.requestedAt,
    updatedAt: job.updatedAt,
    expiresAt: job.expiresAt,
    expired: job.expired ?? false,
    requestedBy: job.requestedBy ?? undefined,
    errorMessage: job.errorMessage,
    summary: {
      totalRegions: 1,
      totalsByRegion: [{ regionId: job.regionId, regionName: `Wilayah ${job.regionId}`, totalGross: 1500000000, totalNet: 1275000000 }],
      totalNeto: 1275000000,
      changePercentage: 5.2,
      topGainers: [],
      topDecliners: [],
      lastTwelveMonths: []
    }
  }));
  return res(ctx.status(200), ctx.json({ data }));
};

const handleGetReportById: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  updateReportStatuses();
  const { id } = req.params as { id: string };
  const job = reportsStore.find((item) => item.id === id);
  if (!job || !canSeeReportJob(mockActor(req), job)) return res(ctx.status(404), ctx.json({ error: "Laporan tidak ditemukan" }));
  return res(
    ctx.status(200),
    ctx.json({
      data: {
        jobId: job.id,
        id: job.id,
        status: job.status,
        format: job.type,
        type: job.type,
        period: job.periodTo,
        periodFrom: job.periodFrom,
        periodTo: job.periodTo,
        regionId: job.regionId,
        regionIds: [job.regionId],
        downloadUrl: job.downloadUrl,
        requestedAt: job.requestedAt,
        updatedAt: job.updatedAt,
        expiresAt: job.expiresAt,
        requestedBy: job.requestedBy ?? undefined,
        errorMessage: job.errorMessage,
        summary: {
          totalRegions: 2,
          totalsByRegion: [
            { regionId: "3301", regionName: "Cilacap", totalGross: 1500000000, totalNet: 1275000000 },
            { regionId: "3302", regionName: "Banyumas", totalGross: 1500000000, totalNet: 1275000000 }
          ],
          totalNeto: 2550000000,
          changePercentage: 5.2,
          topGainers: [],
          topDecliners: [],
          lastTwelveMonths: []
        }
      }
    })
  );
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
        redis: {
          status: "healthy",
          latencyMs: 2,
          details: {
            command: "PING"
          }
        },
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
    ctx.json({ data: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize })
  );
};

const handleGetApproval: ResponseResolver<RestRequest, RestContext> = (req, res, ctx) => {
  if (!hasMockRole(mockActor(req), "viewer")) return forbidden(res, ctx);
  const workflow = findWorkflow(String(req.params.workflowId));
  if (!workflow) return res(ctx.status(404), ctx.json({ error: "Alur persetujuan tidak ditemukan" }));
  return res(ctx.status(200), ctx.json({ data: workflow }));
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
        createdBy: actor.sub,
        rowCount: stagedRowsStore.get(uploadId)?.length ?? null,
        confirmedAt: now
      }
    };
    approvalsStore.unshift(workflow);
  }
  Object.assign(workflow, { status: "under_review", period, submittedBy: actor.sub, submittedAt: now, updatedAt: now });
  return res(ctx.status(200), ctx.json({ data: workflow }));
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
    return res(ctx.status(200), ctx.json({ data: workflow }));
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

  // Region Summary
  rest.get("/api/regions/:id/summary", handleGetRegionSummary),
  rest.get("/api/v1/regions/:id/summary", handleGetRegionSummary),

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
  rest.get("/api/analytics/rankings", handleGetAnalyticsRankings),
  rest.get("/api/v1/analytics/rankings", handleGetAnalyticsRankings),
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
  rest.get("/api/admin/region-scopes", handleListRegionScopes),
  rest.get("/api/v1/admin/region-scopes", handleListRegionScopes),
  rest.get("/api/admin/region-scopes/:userSub", handleGetRegionScopes),
  rest.get("/api/v1/admin/region-scopes/:userSub", handleGetRegionScopes),
  rest.put("/api/admin/region-scopes/:userSub", handlePutRegionScopes),
  rest.put("/api/v1/admin/region-scopes/:userSub", handlePutRegionScopes),
  rest.get("/api/saved-views", handleGetSavedViews),
  rest.get("/api/v1/saved-views", handleGetSavedViews),
  rest.post("/api/saved-views", handlePostSavedView),
  rest.post("/api/v1/saved-views", handlePostSavedView),
  rest.delete("/api/saved-views/:id", handleDeleteSavedView),
  rest.delete("/api/v1/saved-views/:id", handleDeleteSavedView),

  // Reports
  rest.post("/api/reports/export", handlePostReportExport),
  rest.post("/api/v1/reports/export", handlePostReportExport),
  rest.post("/api/reports", handlePostReports),
  rest.post("/api/v1/reports", handlePostReports),
  rest.get("/api/reports", handleGetReports),
  rest.get("/api/v1/reports", handleGetReports),
  rest.get("/api/reports/:id", handleGetReportById),
  rest.get("/api/v1/reports/:id", handleGetReportById),

  // Health
  rest.get("/healthz", handleGetHealthz),
  rest.get("/api/healthz", handleGetHealthz),
  rest.get("/api/v1/healthz", handleGetHealthz),

  // Mock download assets for storage
  rest.get("https://storage.petakeu.local/reports/:filename", (req, res, ctx) => {
    const { filename } = req.params as { filename: string };
    if (filename.endsWith(".pdf")) {
      return res(ctx.status(200), ctx.set("Content-Type", "application/pdf"), ctx.body("%PDF-1.4 mock pdf content"));
    }
    return res(
      ctx.status(200),
      ctx.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
      ctx.body("PK mock xlsx content")
    );
  }),
  rest.get("/api/reports/download/:filename", (req, res, ctx) => {
    const { filename } = req.params as { filename: string };
    if (filename.endsWith(".pdf")) {
      return res(ctx.status(200), ctx.set("Content-Type", "application/pdf"), ctx.body("%PDF-1.4 mock pdf content"));
    }
    return res(
      ctx.status(200),
      ctx.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
      ctx.body("PK mock xlsx content")
    );
  }),

  // FiscalView handlers
  rest.get("/api/rank", (req, res, ctx) => {
    const jenis = req.url.searchParams.get("jenis") || "pendapatan";
    const period = req.url.searchParams.get("period") || "2025-10";
    const top = parseInt(req.url.searchParams.get("top") || "20");
    const data = getRanking(jenis, period, top);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/v1/rank", (req, res, ctx) => {
    const jenis = req.url.searchParams.get("jenis") || "pendapatan";
    const period = req.url.searchParams.get("period") || "2025-10";
    const top = parseInt(req.url.searchParams.get("top") || "20");
    const data = getRanking(jenis, period, top);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/surplus-defisit", (req, res, ctx) => {
    const periode = req.url.searchParams.get("periode") || "2025-10";
    const data = getSurplusDeficit(periode);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/v1/surplus-defisit", (req, res, ctx) => {
    const periode = req.url.searchParams.get("periode") || "2025-10";
    const data = getSurplusDeficit(periode);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/alert", (req, res, ctx) => {
    const level = req.url.searchParams.get("level");
    const data = getAlerts(level || undefined);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/v1/alert", (req, res, ctx) => {
    const level = req.url.searchParams.get("level");
    const data = getAlerts(level || undefined);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.post("/api/export", async (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ downloadUrl: "https://example.com/export.xlsx" }));
  }),
  rest.post("/api/v1/export", async (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ downloadUrl: "https://example.com/export.xlsx" }));
  }),

  // RankFin handlers
  rest.get("/api/rankfin/league", (req, res, ctx) => {
    const periode = req.url.searchParams.get("periode") || "2025-10";
    const data = getLeague(periode);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/v1/rankfin/league", (req, res, ctx) => {
    const periode = req.url.searchParams.get("periode") || "2025-10";
    const data = getLeague(periode);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/rankfin/badges/:regionId", (req, res, ctx) => {
    const { regionId } = req.params;
    const data = getBadges(regionId as string);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/v1/rankfin/badges/:regionId", (req, res, ctx) => {
    const { regionId } = req.params;
    const data = getBadges(regionId as string);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.post("/api/rankfin/challenge", async (_req, res, ctx) => {
    return res(ctx.status(201), ctx.json({ id: "challenge-1", status: "created" }));
  }),
  rest.post("/api/v1/rankfin/challenge", async (_req, res, ctx) => {
    return res(ctx.status(201), ctx.json({ id: "challenge-1", status: "created" }));
  }),

  // IRF alert events (viewer+), newest first.
  ...["/api", "/api/v1"].map((prefix) => rest.get(`${prefix}/defisitwatch/alerts`, handleGetRecentAlerts)),

  // DefisitWatch handlers
  rest.get("/api/defisitwatch/watchlist", (req, res, ctx) => {
    const periode = req.url.searchParams.get("periode") || "2025-10";
    const data = getWatchlist(periode);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/v1/defisitwatch/watchlist", (req, res, ctx) => {
    const periode = req.url.searchParams.get("periode") || "2025-10";
    const data = getWatchlist(periode);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/defisitwatch/daerah/:regionId/penjelasan", (req, res, ctx) => {
    const { regionId } = req.params;
    const data = getRegionDetail(regionId as string);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.get("/api/v1/defisitwatch/daerah/:regionId/penjelasan", (req, res, ctx) => {
    const { regionId } = req.params;
    const data = getRegionDetail(regionId as string);
    return res(ctx.status(200), ctx.json({ data }));
  }),
  rest.post("/api/defisitwatch/alert/test", async (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ status: "sent" }));
  }),
  rest.post("/api/v1/defisitwatch/alert/test", async (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ status: "sent" }));
  })
];
