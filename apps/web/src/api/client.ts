import { buildUrl } from "../config/api";
import { SessionCheckError, getAuthState, getCredentials, replaceRejected, type Credentials , SignInResult, SignedInSession, SignedInUser } from "../lib/auth";
import { isKept, keepAnswer, keptAnswer, showsKept } from "../lib/kept-data";

import type {
  ApprovalListParams,
  ApprovalListResponse,
  ApprovalWorkflow,
  FiscalPeriodLock
} from "../types/approval";
import type { AuditLogFilters, AuditLogQuery, AuditLogResponse } from "../types/audit";
import type { Alert, AlertAssignee, AlertListParams, AlertPage } from "../types/alert";
import type { LeagueItem, WatchlistItem } from "../types/fiscal";
import type { AppNotification, NotificationPreference, UnreadCounts } from "../types/notification";
import type { ReportSchedule, ReportScheduleInput, ReportScheduleList } from "../types/report-schedule";
import type { FiscalRule, FiscalRuleInput, FiscalRulePreview } from "../types/fiscal-rule";
import type { ChoroplethResponse } from "../types/geo";
import type { DataFreshness, SystemHealth, SystemHealthCheck } from "../types/meta";
import type { ComparisonMode } from "../types/comparison";
import type { Forecast } from "../types/forecast";
import type { ApiKey, ApiKeyInput, Webhook } from "../types/integration";
import type { FailedWork, FailedWorkList } from "../types/failed-work";
import type { PrintableReport } from "../types/printable-report";
import type { SavedView, SavedViewChange, SavedViewInput, SavedViewPage } from "../types/saved-view";
import type { MeResponse } from "../types/scope";
import type { Region } from "../types/region";
import type { ReportTemplate, ReportTemplateInput, ReportTemplateSummary } from "../types/report-template";
import type { ReportJob, ReportJobListParams, ReportRequest } from "../types/report";
import type { InviteInput, LinkDelivery, ManagedUser, OpenInvite } from "../types/user";
import type { AuthOptions, InvitePreview, UserSession, TwoFactorSetup, TwoFactorStatus } from "../types/account";
import type { RevenueType } from "../types/revenue";
import type {
  AnalyticsOverview,
  AnalyticsOverviewParams,
  AnalyticsReportingMatrix,
  ReportingMatrixDetail,
  ReportingMatrixNote,
  RevenueTarget,
  RevenueTargetInput,
  RevenueTargetListParams
} from "../types/analytics";
import type {
  StagedUploadRow,
  UploadConfirmationInput,
  UploadCreated,
  UploadRecord,
  UploadRowPatch,
  UploadRowsPage,
  UploadValidationFinding,
  RegionAlias,
  RegionAliasUpdate
} from "../types/upload";

const DEFAULT_API_TIMEOUT_MS = 30_000;

export interface RequestOptions extends Omit<RequestInit, "signal"> {
  timeout?: number;
  signal?: AbortSignal | null;
}

export class ApiTimeoutError extends Error {
  readonly status: number = 408;
  readonly timeoutMs: number;

  constructor(timeoutMs: number, message?: string) {
    super(message ?? `Permintaan melebihi batas waktu ${timeoutMs / 1000} detik.`);
    this.name = "ApiTimeoutError";
    this.timeoutMs = timeoutMs;
    Object.setPrototypeOf(this, ApiTimeoutError.prototype);
  }
}

/**
 * Error returned by an API request that received a non-2xx response.
 *
 * Keeping the HTTP status and the server supplied details on the error lets
 * workflow callers distinguish a recoverable conflict (409) from a terminal
 * upload failure without parsing a stringified response body.
 */
export class ApiHttpError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
    this.details = details;
    Object.setPrototypeOf(this, ApiHttpError.prototype);
  }

  /** The machine-readable reason, when the server gave one. */
  get code(): string | undefined {
    const details = this.details as { code?: unknown } | null | undefined;
    return typeof details?.code === "string" ? details.code : undefined;
  }
}

type ErrorPayload = Record<string, unknown>;

function errorMessage(payload: unknown, fallback: string): string {
  if (typeof payload === "string" && payload.trim() !== "") return payload;
  const source = asObject(payload);
  const nested = asObject(source.error);
  const candidates = [source.message, source.error, source.detail, nested.message];
  const message = candidates.find((candidate) => typeof candidate === "string" && candidate.trim() !== "");
  return typeof message === "string" ? message : fallback;
}

/** Convert a JSON or text response body into the typed API error used by the UI. */
function createApiHttpError(status: number, payload: unknown): ApiHttpError {
  return new ApiHttpError(status, errorMessage(payload, `Permintaan gagal (status ${status})`), asObject(payload).details ?? payload);
}

async function responseError(response: Response): Promise<ApiHttpError> {
  const text = await response.text();
  let payload: unknown = text;
  if (text.trim() !== "") {
    try {
      payload = JSON.parse(text) as ErrorPayload;
    } catch {
      // Keep the original text as the details for plain-text proxy errors.
    }
  }
  return createApiHttpError(response.status, payload);
}

/**
 * Sends the request as the signed-in user. When the server no longer accepts the
 * access token, renews it and tries once more.
 */
export interface BoundariesQuery {
  level: 1 | 2;
  /** Only the kabupaten/kota of this province. */
  parent?: string;
  detail?: boolean;
}

/** Empty or absent: everything. */
export interface RevenueFilters {
  revenueTypes?: string[];
  provinceIds?: string[];
}

export async function fetchWithTimeout(input: string | URL, init: RequestOptions = {}): Promise<Response> {
  return sendAs(await getCredentials(), input, init);
}

async function sendAs(credentials: Credentials, input: string | URL, init: RequestOptions = {}): Promise<Response> {
  const response = await send(input, init, credentials.token);
  if (response.status !== 401 || !credentials.token) return response;
  const renewed = await replaceRejected(credentials);
  return renewed ? send(input, init, renewed.token) : response;
}

async function send(input: string | URL, init: RequestOptions, token: string | null): Promise<Response> {
  const { timeout = DEFAULT_API_TIMEOUT_MS, signal: callerSignal, ...restInit } = init;
  const headers = new Headers(restInit.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let isTimedOut = false;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  if (timeout > 0 && Number.isFinite(timeout)) {
    timeoutId = setTimeout(() => {
      isTimedOut = true;
      controller.abort(new Error(`Batas waktu ${timeout} ms terlampaui`));
    }, timeout);
  }

  try {
    const response = await fetch(input, {
      ...restInit,
      headers,
      signal: controller.signal
    });
    if (!response.headers.get("content-type")?.includes("json")) return response;
    // Read here, so that the time limit covers an answer that stops halfway. Downloads may take longer.
    const { status, statusText, headers: responseHeaders } = response;
    return new Response(await response.arrayBuffer(), { status, statusText, headers: responseHeaders });
  } catch (err: unknown) {
    if (isTimedOut) {
      throw new ApiTimeoutError(timeout, `Permintaan waktu habis setelah ${timeout / 1000} detik.`);
    }
    throw err;
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

/** No server at the other end: no connection, no answer in time, or only a gateway that says so. */
const isUnreachable = (error: unknown) =>
  error instanceof TypeError || error instanceof SessionCheckError || error instanceof ApiTimeoutError || (error instanceof ApiHttpError && [502, 503, 504].includes(error.status));

async function fetchJson<T>(input: string | URL, init?: RequestOptions): Promise<T> {
  const url = String(input);
  const kept = isKept(url, init?.method);
  const { epoch: asked } = getAuthState();
  try {
    const sender = await getCredentials();
    const response = await sendAs(sender, input, init);
    if (!response.ok) throw await responseError(response);
    const data = (await response.json()) as T;
    // Somebody may have signed out, or in, while it was on its way.
    if (kept) void keepAnswer(sender.userId, url, data, () => getAuthState().epoch === sender.epoch);
    return data;
  } catch (error) {
    const { epoch, user } = getAuthState();
    const answer = kept && epoch === asked && isUnreachable(error) ? await keptAnswer(user?.id ?? null, url) : null;
    if (!answer || getAuthState().epoch !== asked) throw error;
    showsKept(answer.savedAt);
    return answer.data as T;
  }
}

/**
 * For endpoints around accounts, which may answer without a body. `signedIn` is a
 * token already at hand, for requests sent while the session is held still by
 * `signIn` or `signOut`: fetching one there would wait for itself.
 */
async function sendAccountRequest(method: string, path: string, body: unknown, signedIn: boolean | string): Promise<Response> {
  const init: RequestOptions = {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  };
  const url = buildUrl(path);
  const response = signedIn === true ? await fetchWithTimeout(url, init) : await send(url, init, signedIn || null);
  if (!response.ok) throw await responseError(response);
  return response;
}

async function accountJson<T>(method: string, path: string, body?: unknown, signedIn: boolean | string = false): Promise<T> {
  const response = await sendAccountRequest(method, path, body, signedIn);
  return ((await response.json()) as { data: T }).data;
}

/** A file with the name that the server gives it; `filename*` has the letters that `filename` cannot hold. */
async function download(path: string, fallback: string): Promise<{ file: Blob; filename: string }> {
  const response = await fetchWithTimeout(buildUrl(path), { timeout: 5 * 60_000 });
  if (!response.ok) throw await responseError(response);
  const header = response.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : /filename="([^"]+)"/.exec(header)?.[1] ?? fallback;
  return { file: new Blob([await response.arrayBuffer()], { type: response.headers.get("content-type") ?? "application/octet-stream" }), filename };
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonObject) : {};
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/\s/g, "").replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

type StagedRowPayload = Omit<StagedUploadRow, "findings"> & {
  findings: Array<Omit<UploadValidationFinding, "findingId"> & { id: string }>;
};

function toStagedRow(row: StagedRowPayload): StagedUploadRow {
  return { ...row, findings: row.findings.map(({ id, ...finding }) => ({ ...finding, findingId: id })) };
}

/** Query value for a list filter; an empty list means "no filter". */
function listParam(values: readonly string[] | undefined): string | undefined {
  return values?.length ? values.join(",") : undefined;
}

const HEALTH_STATUSES = ["healthy", "degraded", "unhealthy"] as const;
type ComponentHealthStatus = (typeof HEALTH_STATUSES)[number];

function asHealthStatus(value: unknown): ComponentHealthStatus | null {
  return typeof value === "string" && (HEALTH_STATUSES as readonly string[]).includes(value)
    ? (value as ComponentHealthStatus)
    : null;
}

function UNKNOWN_SYSTEM_HEALTH(): SystemHealth {
  return { status: "unknown", checks: {}, timestamp: null, uptime: null };
}

function normalizeSystemHealth(value: unknown): SystemHealth {
  const source = asObject(value);
  const status = asHealthStatus(source.status);
  if (!status) return UNKNOWN_SYSTEM_HEALTH();
  const checks: Record<string, SystemHealthCheck> = {};
  for (const [name, raw] of Object.entries(asObject(source.checks))) {
    const check = asObject(raw);
    const checkStatus = asHealthStatus(check.status);
    if (!checkStatus) continue;
    const latencyMs = asNumber(check.latencyMs);
    const error = asString(check.error);
    checks[name] = {
      status: checkStatus,
      ...(latencyMs === null ? {} : { latencyMs }),
      ...(error === null ? {} : { error })
    };
  }
  return {
    status,
    checks,
    timestamp: asString(source.timestamp),
    uptime: asNumber(source.uptime)
  };
}

function postJson<T>(url: string, body: unknown, options?: RequestOptions): Promise<T> {
  const headers = new Headers(options?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetchJson<T>(url, { ...options, method: "POST", headers, body: JSON.stringify(body) });
}

export const apiClient = {
  getRegions(params: { level?: "province" | "regency"; parent?: string; pageSize?: number } = {}, options?: RequestOptions) {
    const url = buildUrl("/regions", params);
    return fetchJson<{ data: Region[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>(
      url,
      options
    ).then((res) => res.data);
  },
  getChoropleth(period: string, options?: RequestOptions & { publicMode?: boolean; level?: 1 | 2; parent?: string; comparison?: ComparisonMode; revenueTypes?: string[] }) {
    const { publicMode, level, parent, comparison, revenueTypes, ...requestOptions } = options ?? {};
    const url = buildUrl("/geo/choropleth", {
      period,
      public: publicMode ? "1" : undefined,
      level,
      parent,
      cmp: comparison,
      geometry: "0",
      revenueTypes: listParam(revenueTypes)
    });
    return fetchJson<ChoroplethResponse>(url, requestOptions);
  },
  getRevenueTypes(options?: RequestOptions) {
    return fetchJson<{ data: RevenueType[] }>(buildUrl("/revenue-types"), options).then((res) => res.data);
  },
  /** Every version of the provincial share rules, current ones first (viewer+). */
  listFiscalRules(options?: RequestOptions) {
    return fetchJson<{ data: FiscalRule[] }>(buildUrl("/fiscal-rules"), options).then((res) => res.data);
  },
  /** What a rule would change, without saving it (admin). */
  previewFiscalRule(input: FiscalRuleInput, options?: RequestOptions) {
    return postJson<{ data: FiscalRulePreview }>(buildUrl("/fiscal-rules/preview"), input, options).then((res) => res.data);
  },
  createFiscalRule(input: FiscalRuleInput, options?: RequestOptions) {
    return postJson<{ data: FiscalRule }>(buildUrl("/fiscal-rules"), input, options).then((res) => res.data);
  },
  endFiscalRule(id: string, input: { effectiveTo: string; reason: string }, options?: RequestOptions) {
    return postJson<{ data: FiscalRule }>(buildUrl(`/fiscal-rules/${encodeURIComponent(id)}/end`), input, options).then((res) => res.data);
  },
  /** Months (YYYY-MM, newest first) that have payment data. */
  getPeriods(options?: RequestOptions) {
    const url = buildUrl("/geo/periods");
    return fetchJson<{ data: string[] }>(url, options).then((res) => res.data);
  },
  /** When the displayed data last changed and when the MV was last refreshed (any role). */
  getFreshness(options?: RequestOptions) {
    const url = buildUrl("/meta/freshness");
    return fetchJson<{ data: DataFreshness }>(url, options).then((res) => res.data);
  },
  /**
   * Component health from the authenticated `GET /meta/health` (viewer+), through the normal API base
   * (never `/healthz` on the SPA origin). Both 200 and 503 answer `{ data: SystemHealth }` and are
   * returned, not thrown; any other failure (network, parse, 401/403, unexpected body) is "unknown".
   */
  async getSystemHealth(options?: RequestOptions): Promise<SystemHealth> {
    const url = buildUrl("/meta/health");
    try {
      const response = await fetchWithTimeout(url, options);
      if (!response.ok && response.status !== 503) return UNKNOWN_SYSTEM_HEALTH();
      return normalizeSystemHealth(asObject(await response.json()).data);
    } catch {
      return UNKNOWN_SYSTEM_HEALTH();
    }
  },
  /** DefisitWatch watchlist for a month. The server reads `periode`, not `period`. */
  /** By region id; the browser keeps them for an hour. `detail` for a close look. */
  getBoundaries({ level, parent, detail }: BoundariesQuery, options?: RequestOptions) {
    const url = buildUrl("/geo/boundaries", { level, parent, detail: detail ? "1" : undefined });
    return fetchJson<{ data: Record<string, GeoJSON.Geometry> }>(url, options).then((res) => res.data);
  },
  getWatchlist(period: string, { revenueTypes, provinceIds }: RevenueFilters = {}, options?: RequestOptions) {
    const url = buildUrl("/defisitwatch/watchlist", { periode: period, revenueTypes: listParam(revenueTypes), provinceIds: listParam(provinceIds) });
    return fetchJson<{ data: WatchlistItem[] }>(url, options).then((res) => res.data);
  },
  /** RankFin league for a month. The server reads `periode`, not `period`. */
  getLeague(period: string, { revenueTypes, provinceIds }: RevenueFilters = {}, options?: RequestOptions) {
    const url = buildUrl("/rankfin/league", { periode: period, revenueTypes: listParam(revenueTypes), provinceIds: listParam(provinceIds) });
    return fetchJson<{ data: LeagueItem[] }>(url, options).then((res) => res.data);
  },
  getAnalyticsOverview(params: AnalyticsOverviewParams, options?: RequestOptions) {
    const url = buildUrl("/analytics/overview", {
      period: params.period,
      from: params.from,
      to: params.to,
      provinceIds: listParam(params.provinceIds),
      revenueTypes: listParam(params.revenueTypes),
      ranking: params.ranking,
      amountBasis: params.amountBasis,
      cmp: params.comparison
    });
    return fetchJson<{ data: AnalyticsOverview }>(url, options).then((res) => res.data);
  },
  /** The report of every region and month. */
  getReportingMatrix({ period, from, to, provinceIds, revenueTypes, amountBasis }: AnalyticsOverviewParams, options?: RequestOptions) {
    const url = buildUrl("/analytics/reporting-matrix", { period, from, to, provinceIds: listParam(provinceIds), revenueTypes: listParam(revenueTypes), amountBasis });
    return fetchJson<{ data: AnalyticsReportingMatrix }>(url, options).then((res) => res.data);
  },
  getForecast(period: string, { revenueTypes, provinceIds }: RevenueFilters = {}, options?: RequestOptions) {
    const url = buildUrl("/analytics/forecast", { period, revenueTypes: listParam(revenueTypes), provinceIds: listParam(provinceIds) });
    return fetchJson<{ data: Forecast }>(url, options).then((res) => res.data);
  },
  getReportingMatrixDetail(regionId: string, period: string, revenueTypes: string[] = [], options?: RequestOptions) {
    const url = buildUrl(`/analytics/reporting-matrix/${encodeURIComponent(regionId)}/${encodeURIComponent(period)}`, { revenueTypes: listParam(revenueTypes) });
    return fetchJson<{ data: ReportingMatrixDetail }>(url, options).then((res) => res.data);
  },
  /** Create or replace the note of one reporting-matrix cell (operator+). */
  upsertReportingNote(regionId: string, period: string, note: string, options?: RequestOptions) {
    const url = buildUrl(`/analytics/reporting-matrix/${encodeURIComponent(regionId)}/${encodeURIComponent(period)}/note`);
    const headers = new Headers(options?.headers);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return fetchJson<{ data: ReportingMatrixNote }>(url, { ...options, method: "PUT", headers, body: JSON.stringify({ note }) }).then(
      (res) => res.data
    );
  },
  /** Delete the note of one reporting-matrix cell (operator+); the server answers 204. */
  async deleteReportingNote(regionId: string, period: string, options?: RequestOptions): Promise<void> {
    const url = buildUrl(`/analytics/reporting-matrix/${encodeURIComponent(regionId)}/${encodeURIComponent(period)}/note`);
    const response = await fetchWithTimeout(url, { ...options, method: "DELETE" });
    if (!response.ok) {
      throw await responseError(response);
    }
  },
  listRegionAliases(
    params: { query?: string; regionId?: string; provinceId?: string; active?: boolean } = {},
    options?: RequestOptions
  ) {
    const { active, ...rest } = params;
    const url = buildUrl("/region-aliases", { ...rest, active: active === undefined ? undefined : String(active) });
    return fetchJson<{ data?: RegionAlias[] } | RegionAlias[]>(url, options).then((payload) => {
      if (Array.isArray(payload)) return payload;
      return payload.data ?? [];
    });
  },
  createRegionAlias(input: { alias: string; regionId: string; provinceId?: string }, options?: RequestOptions) {
    const url = buildUrl("/region-aliases");
    const headers = new Headers(options?.headers);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return fetchJson<{ data?: RegionAlias } | RegionAlias>(url, {
      ...options,
      method: "POST",
      headers,
      body: JSON.stringify(input)
    }).then((payload) => (asObject(payload).data ?? payload) as RegionAlias);
  },
  /** Rename, re-point or (re)activate one alias (admin). */
  updateRegionAlias(aliasId: string, input: RegionAliasUpdate, options?: RequestOptions) {
    const url = buildUrl(`/region-aliases/${encodeURIComponent(aliasId)}`);
    const headers = new Headers(options?.headers);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return fetchJson<{ data?: RegionAlias } | RegionAlias>(url, {
      ...options,
      method: "PATCH",
      headers,
      body: JSON.stringify(input)
    }).then((payload) => (asObject(payload).data ?? payload) as RegionAlias);
  },
  /** Soft-deactivate one alias (admin); the server answers with the updated alias. */
  deactivateRegionAlias(aliasId: string, options?: RequestOptions) {
    const url = buildUrl(`/region-aliases/${encodeURIComponent(aliasId)}`);
    return fetchJson<{ data?: RegionAlias } | RegionAlias>(url, { ...options, method: "DELETE" }).then(
      (payload) => (asObject(payload).data ?? payload) as RegionAlias
    );
  },
  uploadFile(formData: FormData, options?: RequestOptions) {
    return fetchJson<UploadCreated>(buildUrl("/uploads"), { ...options, method: "POST", body: formData });
  },
  getUpload(uploadId: string, options?: RequestOptions) {
    return fetchJson<{ data: UploadRecord }>(buildUrl(`/uploads/${encodeURIComponent(uploadId)}`), options).then((res) => res.data);
  },
  /** The file as it was sent. */
  downloadUploadFile(uploadId: string) {
    return download(`/uploads/${encodeURIComponent(uploadId)}/file`, `unggahan-${uploadId}`);
  },
  getUploadRows(uploadId: string, params: { page?: number; pageSize?: number; onlyFindings?: boolean } = {}, options?: RequestOptions): Promise<UploadRowsPage> {
    const url = buildUrl(`/uploads/${encodeURIComponent(uploadId)}/rows`, { page: params.page, pageSize: params.pageSize, findings: params.onlyFindings ? "true" : undefined });
    return fetchJson<{ data: StagedRowPayload[]; meta: UploadRowsPage["meta"] }>(url, options).then(({ data, meta }) => ({ data: data.map(toStagedRow), meta }));
  },
  /** Corrects one row; the server checks the whole file again. */
  updateUploadRow(uploadId: string, rowId: string, patch: UploadRowPatch, options?: RequestOptions) {
    const url = buildUrl(`/uploads/${encodeURIComponent(uploadId)}/rows/${encodeURIComponent(rowId)}`);
    const headers = new Headers(options?.headers);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return fetchJson<{ data: StagedRowPayload }>(url, { ...options, method: "PATCH", headers, body: JSON.stringify(patch) }).then((res) => toStagedRow(res.data));
  },
  /** Saves every row that is not left out, or none. */
  confirmUpload(uploadId: string, input: UploadConfirmationInput, options?: RequestOptions) {
    return postJson<{ data: UploadRecord }>(buildUrl(`/uploads/${encodeURIComponent(uploadId)}/confirm`), input, options).then((res) => res.data);
  },
  cancelUpload(uploadId: string, options?: RequestOptions) {
    return postJson<{ data: UploadRecord }>(buildUrl(`/uploads/${encodeURIComponent(uploadId)}/cancel`), {}, options).then((res) => res.data);
  },
  async downloadUploadTemplate(options?: RequestOptions) {
    const url = buildUrl("/uploads/template");
    const response = await fetchWithTimeout(url, options);
    if (!response.ok) {
      throw await responseError(response);
    }
    // Re-wrap the bytes with the current realm's Blob constructor. Node 18/20
    // fetch implementations can return an undici Blob that fails
    // `instanceof Blob` in the jsdom/browser test realm.
    return new Blob([await response.arrayBuffer()], {
      type: response.headers.get("content-type") ?? "application/octet-stream"
    });
  },
  createReport(payload: ReportRequest, options?: RequestOptions) {
    const url = buildUrl("/reports/export");
    const headers = new Headers(options?.headers);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return fetchJson<{ data: ReportJob }>(url, {
      ...options,
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    }).then((res) => res.data);
  },
  async listApiKeys() {
    return (await fetchJson<{ data: ApiKey[] }>(buildUrl("/api-keys"))).data;
  },
  /** `key` is in this answer only. */
  createApiKey(input: ApiKeyInput) {
    return accountJson<{ apiKey: ApiKey; key: string }>("POST", "/api-keys", input, true);
  },
  async revokeApiKey(id: string) {
    await sendAccountRequest("DELETE", `/api-keys/${encodeURIComponent(id)}`, undefined, true);
  },
  async listWebhooks() {
    return (await fetchJson<{ data: Webhook[] }>(buildUrl("/webhooks"))).data;
  },
  /** `secret` is in this answer only. */
  createWebhook(input: Pick<Webhook, "name" | "url">) {
    return accountJson<{ webhook: Webhook; secret: string }>("POST", "/webhooks", input, true);
  },
  async deleteWebhook(id: string) {
    await sendAccountRequest("DELETE", `/webhooks/${encodeURIComponent(id)}`, undefined, true);
  },
  async pingWebhook(id: string) {
    await sendAccountRequest("POST", `/webhooks/${encodeURIComponent(id)}/ping`, undefined, true);
  },
  listFailedWork() {
    return fetchJson<FailedWorkList>(buildUrl("/failed-work"));
  },
  async retryFailedWork({ kind, id }: Pick<FailedWork, "kind" | "id">) {
    await sendAccountRequest("POST", `/failed-work/${kind}/${encodeURIComponent(id)}/retry`, undefined, true);
  },
  retryAllFailedWork() {
    return accountJson<{ started: number }>("POST", "/failed-work/retry", undefined, true);
  },
  async dismissFailedWork({ kind, id }: Pick<FailedWork, "kind" | "id">) {
    await sendAccountRequest("DELETE", `/failed-work/${kind}/${encodeURIComponent(id)}`, undefined, true);
  },
  /** The same report again, with today's figures. */
  repeatReport(jobId: string) {
    return accountJson<ReportJob>("POST", `/reports/${encodeURIComponent(jobId)}/repeat`, undefined, true);
  },
  listUploads(options?: RequestOptions) {
    const url = buildUrl("/uploads");
    return fetchJson<{ data: UploadRecord[] }>(url, options).then((res) => res.data);
  },
  listReportJobs(params: ReportJobListParams = {}, options?: RequestOptions) {
    const url = buildUrl("/reports", { status: params.status, limit: params.limit });
    return fetchJson<{ data: ReportJob[] }>(url, options).then((res) => res.data);
  },
  /** The file itself, fetched with the user's credentials. */
  downloadReport(jobId: string) {
    return download(`/reports/${encodeURIComponent(jobId)}/file`, `laporan-${jobId}`);
  },
  listReportSchedules() {
    return fetchJson<ReportScheduleList>(buildUrl("/report-schedules"));
  },
  createReportSchedule(input: ReportScheduleInput) {
    return accountJson<ReportSchedule>("POST", "/report-schedules", input, true);
  },
  updateReportSchedule({ id, input }: { id: string; input: ReportScheduleInput }) {
    return accountJson<ReportSchedule>("PUT", `/report-schedules/${encodeURIComponent(id)}`, input, true);
  },
  async deleteReportSchedule(id: string) {
    await sendAccountRequest("DELETE", `/report-schedules/${encodeURIComponent(id)}`, undefined, true);
  },
  /** Makes and sends the report now, besides its regular times. */
  runReportSchedule(id: string) {
    return accountJson<{ reportId: string }>("POST", `/report-schedules/${encodeURIComponent(id)}/run`, undefined, true);
  },
  listAlerts(params: AlertListParams = {}) {
    return fetchJson<AlertPage>(buildUrl("/alerts", { ...params, unread: params.unread ? "true" : undefined }));
  },
  /** Without ids: every open alert. */
  async markAlertsRead(ids?: string[]) {
    await sendAccountRequest("POST", "/alerts/read", ids ? { ids } : {}, true);
  },
  acknowledgeAlert({ id, note }: { id: string; note?: string }) {
    return accountJson<Alert>("POST", `/alerts/${encodeURIComponent(id)}/acknowledge`, note ? { note } : {}, true);
  },
  reopenAlert({ id, note }: { id: string; note?: string }) {
    return accountJson<Alert>("POST", `/alerts/${encodeURIComponent(id)}/reopen`, note ? { note } : {}, true);
  },
  assignAlert({ id, userId }: { id: string; userId: string | null }) {
    return accountJson<Alert>("POST", `/alerts/${encodeURIComponent(id)}/assign`, { userId }, true);
  },
  /** People who can work on the alert's region. */
  listAlertAssignees(id: string) {
    return accountJson<AlertAssignee[]>("GET", `/alerts/${encodeURIComponent(id)}/assignees`, undefined, true);
  },
  getUnreadCounts() {
    return accountJson<UnreadCounts>("GET", "/notifications/summary", undefined, true);
  },
  listNotifications(before?: string) {
    return fetchJson<{ data: AppNotification[]; meta: { hasMore: boolean } }>(buildUrl("/notifications", { before }));
  },
  /** Without ids: all of them. */
  async markNotificationsRead(ids?: string[]) {
    await sendAccountRequest("POST", "/notifications/read", ids ? { ids } : {}, true);
  },
  listNotificationPreferences() {
    return accountJson<NotificationPreference[]>("GET", "/notifications/preferences", undefined, true);
  },
  saveNotificationPreference({ kind, inApp, email }: { kind: string; inApp: boolean; email: boolean }) {
    return accountJson<NotificationPreference[]>("PUT", `/notifications/preferences/${encodeURIComponent(kind)}`, { inApp, email }, true);
  },
  listApprovals(params: ApprovalListParams = {}, options?: RequestOptions) {
    const url = buildUrl("/approvals", {
      status: params.status,
      period: params.period,
      page: params.page,
      pageSize: params.pageSize
    });
    return fetchJson<ApprovalListResponse>(url, options).then((res) => ({ data: res.data ?? [], total: res.total ?? 0 }));
  },
  submitApproval(uploadId: string, period?: string, options?: RequestOptions) {
    const url = buildUrl(`/approvals/uploads/${encodeURIComponent(uploadId)}/submit`);
    return postJson<{ data: ApprovalWorkflow }>(url, period ? { period } : {}, options).then((res) => res.data);
  },
  reviewApproval(workflowId: string, notes?: string, options?: RequestOptions) {
    const url = buildUrl(`/approvals/uploads/${encodeURIComponent(workflowId)}/review`);
    return postJson<{ data: ApprovalWorkflow }>(url, notes ? { notes } : {}, options).then((res) => res.data);
  },
  approveApproval(workflowId: string, options?: RequestOptions) {
    const url = buildUrl(`/approvals/uploads/${encodeURIComponent(workflowId)}/approve`);
    return postJson<{ data: ApprovalWorkflow }>(url, {}, options).then((res) => res.data);
  },
  publishApproval(workflowId: string, options?: RequestOptions) {
    const url = buildUrl(`/approvals/uploads/${encodeURIComponent(workflowId)}/publish`);
    return postJson<{ data: ApprovalWorkflow }>(url, {}, options).then((res) => res.data);
  },
  listPeriodLocks(options?: RequestOptions) {
    const url = buildUrl("/approvals/periods/locks");
    return fetchJson<{ data: FiscalPeriodLock[] }>(url, options).then((res) => res.data ?? []);
  },
  lockPeriod(period: string, reason?: string, options?: RequestOptions) {
    const url = buildUrl(`/approvals/periods/${encodeURIComponent(period)}/lock`);
    return postJson<{ data: FiscalPeriodLock }>(url, reason ? { reason } : {}, options).then((res) => res.data);
  },
  unlockPeriod(period: string, reason?: string, options?: RequestOptions) {
    const url = buildUrl(`/approvals/periods/${encodeURIComponent(period)}/unlock`);
    return postJson<{ data: { period: string; unlockedBy: string; unlockedAt: string } }>(url, reason ? { reason } : {}, options).then(
      (res) => res.data
    );
  },
  /** Revenue targets (viewer+). `provinceIds` is sent comma-separated, as the server parses it. */
  listTargets(params: RevenueTargetListParams = {}, options?: RequestOptions) {
    const url = buildUrl("/analytics/targets", {
      regionId: params.regionId,
      period: params.period,
      from: params.from,
      to: params.to,
      provinceIds: listParam(params.provinceIds),
      revenueTypes: listParam(params.revenueTypes)
    });
    return fetchJson<{ data: RevenueTarget[] }>(url, options).then((res) => res.data ?? []);
  },
  /** Upsert one target on (regionId, period, revenueType) (operator+). A locked period answers 409. */
  registerTarget(payload: RevenueTargetInput, options?: RequestOptions) {
    const url = buildUrl("/analytics/targets");
    return postJson<{ data: RevenueTarget }>(url, payload, options).then((res) => res.data);
  },
  /** Shared report-template library (operator+ read). */
  listReportTemplates(options?: RequestOptions) {
    const url = buildUrl("/report-templates");
    return fetchJson<{ data: ReportTemplateSummary[] }>(url, options).then((res) => res.data ?? []);
  },
  getReportTemplate(id: string, options?: RequestOptions) {
    const url = buildUrl(`/report-templates/${encodeURIComponent(id)}`);
    return fetchJson<{ data: ReportTemplate }>(url, options).then((res) => res.data);
  },
  /** Create a template (admin); the server answers 201, or 409 for a duplicate (case-insensitive) name. */
  createReportTemplate(input: ReportTemplateInput, options?: RequestOptions) {
    const url = buildUrl("/report-templates");
    return postJson<{ data: ReportTemplate }>(url, input, options).then((res) => res.data);
  },
  /** Replace a template's name, description, layout and branding (admin). */
  updateReportTemplate(id: string, input: ReportTemplateInput, options?: RequestOptions) {
    const url = buildUrl(`/report-templates/${encodeURIComponent(id)}`);
    const headers = new Headers(options?.headers);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return fetchJson<{ data: ReportTemplate }>(url, {
      ...options,
      method: "PUT",
      headers,
      body: JSON.stringify(input)
    }).then((res) => res.data);
  },
  /** The latest month with figures, as a report, for the preview of a template (operator+). */
  getReportPreviewData() {
    return fetchJson<{ data: PrintableReport }>(buildUrl("/report-templates/preview-data")).then((res) => res.data);
  },
  /** One report while it is being made, with the token that the server gave its print browser. */
  getPrintableReport(token: string) {
    return accountJson<PrintableReport>("GET", "/print/report", undefined, token);
  },
  /** Delete a template (admin); the server answers 204. */
  async deleteReportTemplate(id: string, options?: RequestOptions): Promise<void> {
    const url = buildUrl(`/report-templates/${encodeURIComponent(id)}`);
    const response = await fetchWithTimeout(url, { ...options, method: "DELETE" });
    if (!response.ok) {
      throw await responseError(response);
    }
  },
  /** One's own saved views and the ones shared with the team, optionally for one page (viewer+). */
  listSavedViews(page?: SavedViewPage, options?: RequestOptions) {
    const url = buildUrl("/saved-views", { page });
    return fetchJson<{ data: SavedView[] }>(url, options).then((res) => res.data ?? []);
  },
  /** Save the current filters under a name; a duplicate name for the page answers 409. */
  createSavedView(input: SavedViewInput) {
    return accountJson<SavedView>("POST", "/saved-views", input, true);
  },
  updateSavedView({ id, change }: { id: string; change: SavedViewChange }) {
    return accountJson<SavedView>("PATCH", `/saved-views/${encodeURIComponent(id)}`, change, true);
  },
  async deleteSavedView(id: string) {
    await sendAccountRequest("DELETE", `/saved-views/${encodeURIComponent(id)}`, undefined, true);
  },
  /** The caller's identity and effective region scope (any authenticated role). */
  getAuthOptions() {
    return accountJson<AuthOptions>("GET", "/auth/options");
  },
  login(input: { email: string; password: string }) {
    return accountJson<SignInResult>("POST", "/auth/login", input);
  },
  /** `recoveryCodes` when this sign-in connected an app. */
  verifySecondFactor(input: { challenge: string; code: string }) {
    return accountJson<SignedInSession & { recoveryCodes?: string[] }>("POST", "/auth/second-factor", input);
  },
  /** The provider's address to go to. */
  startSso() {
    return accountJson<{ url: string }>("POST", "/auth/oidc/start");
  },
  /** `query`: what the provider added to the return address. */
  finishSso(query: string) {
    return accountJson<SignInResult>("POST", "/auth/oidc/finish", { query });
  },
  getTwoFactor() {
    return accountJson<TwoFactorStatus>("GET", "/auth/two-factor", undefined, true);
  },
  setUpTwoFactor(password: string) {
    return accountJson<TwoFactorSetup>("POST", "/auth/two-factor/setup", { password }, true);
  },
  enableTwoFactor(input: { token: string; code: string }) {
    return accountJson<{ recoveryCodes: string[] }>("POST", "/auth/two-factor/enable", input, true);
  },
  renewRecoveryCodes(code: string) {
    return accountJson<{ recoveryCodes: string[] }>("POST", "/auth/two-factor/recovery-codes", { code }, true);
  },
  /** The owner says that the codes are written down. */
  async confirmRecoveryCodes() {
    await sendAccountRequest("POST", "/auth/two-factor/recovery-codes/kept", undefined, true);
  },
  async disableTwoFactor(code: string) {
    await sendAccountRequest("POST", "/auth/two-factor/disable", { code }, true);
  },
  /** Ends every session of the account, this one included. */
  async logoutEverywhere(token: string) {
    await sendAccountRequest("POST", "/auth/logout-all", undefined, token);
  },
  async forgotPassword(email: string) {
    await sendAccountRequest("POST", "/auth/forgot-password", { email }, false);
  },
  async resetPassword(input: { token: string; password: string }) {
    await sendAccountRequest("POST", "/auth/reset-password", input, false);
  },
  /** Ends every session of the account and gives this browser a new one. */
  changePassword(input: { currentPassword: string; newPassword: string }, token: string) {
    return accountJson<SignedInSession>("POST", "/auth/change-password", input, token);
  },
  getInvite(token: string) {
    return accountJson<InvitePreview>("POST", "/auth/invite", { token });
  },
  acceptInvite(input: { token: string; name: string; password: string }) {
    return accountJson<SignInResult>("POST", "/auth/accept-invite", input);
  },
  listSessions() {
    return accountJson<UserSession[]>("GET", "/auth/sessions", undefined, true);
  },
  async endSession(id: string) {
    await sendAccountRequest("DELETE", `/auth/sessions/${encodeURIComponent(id)}`, undefined, true);
  },
  updateName(name: string) {
    return accountJson<SignedInUser>("PATCH", "/me", { name }, true);
  },
  getMe(options?: RequestOptions) {
    const url = buildUrl("/me");
    return fetchJson<{ data: MeResponse }>(url, options).then((res) => res.data);
  },
  listUsers() {
    return accountJson<ManagedUser[]>("GET", "/users", undefined, true);
  },
  listInvites() {
    return accountJson<OpenInvite[]>("GET", "/users/invites", undefined, true);
  },
  inviteUser(input: InviteInput) {
    return accountJson<LinkDelivery>("POST", "/users/invites", input, true);
  },
  /** Makes a new link; the earlier one stops working. */
  renewInvite(id: string) {
    return accountJson<LinkDelivery>("POST", `/users/invites/${encodeURIComponent(id)}/renew`, undefined, true);
  },
  async cancelInvite(id: string) {
    await sendAccountRequest("DELETE", `/users/invites/${encodeURIComponent(id)}`, undefined, true);
  },
  updateUser({ id, ...changes }: { id: string; role?: SignedInUser["role"]; email?: string; name?: string; disabled?: boolean }) {
    return accountJson<ManagedUser>("PATCH", `/users/${encodeURIComponent(id)}`, changes, true);
  },
  /** An empty list means all regions. */
  setUserRegions({ id, regionIds }: { id: string; regionIds: string[] }) {
    return accountJson<ManagedUser>("PUT", `/users/${encodeURIComponent(id)}/regions`, { regionIds }, true);
  },
  resetUserPassword(id: string) {
    return accountJson<LinkDelivery>("POST", `/users/${encodeURIComponent(id)}/reset-password`, undefined, true);
  },
  /** For someone who lost their authenticator app; also ends their sessions. */
  async resetUserTwoFactor(id: string) {
    await sendAccountRequest("POST", `/users/${encodeURIComponent(id)}/reset-two-factor`, undefined, true);
  },
  endUserSessions(id: string) {
    return accountJson<{ ended: number }>("POST", `/users/${encodeURIComponent(id)}/end-sessions`, undefined, true);
  },
  listAuditLogs(params: AuditLogQuery, options?: RequestOptions) {
    const url = buildUrl("/audit-logs", { ...params });
    return fetchJson<AuditLogResponse>(url, options);
  },
  async exportAuditLogs(filters: AuditLogFilters, options?: RequestOptions) {
    const url = buildUrl("/audit-logs/export", { ...filters });
    const response = await fetchWithTimeout(url, {
      ...options,
      headers: {
        ...(options?.headers as Record<string, string> | undefined),
        Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      }
    });
    if (!response.ok) {
      throw await responseError(response);
    }
    // Re-wrap with this realm's Blob (see downloadUploadTemplate).
    return new Blob([await response.arrayBuffer()], {
      type: response.headers.get("content-type") ?? "application/octet-stream"
    });
  }
};
