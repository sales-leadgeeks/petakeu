// @vitest-environment-options { "url": "http://localhost/" }
import { File as NodeFile } from "node:buffer";

import { setupServer } from "msw/node";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { differences, merge, shapeOf, unpack, type PackedShape, type Shape } from "../../../../../scripts/lib/json-shape.mjs";
import recorded from "../../test/api-shapes.json";
import { handlers } from "../handlers";
import { MOCK_CODE, MOCK_PASSWORD, mockAuthorization } from "../identity";

/**
 * Holds the mocks to the real API. Its answers are recorded by the server test
 * `api-shapes.integration.test.ts`; that one fails when the API changes, and
 * this one until the mocks follow.
 */

const real = recorded as { routes: string[]; answers: Record<string, { status: number[]; body: PackedShape | null }> };

const admin = mockAuthorization({ sub: "admin-demo", role: "admin", name: "Dewi Lestari" });
const operator = mockAuthorization({ sub: "operator-demo", role: "operator", name: "Budi Santoso" });
const viewer = mockAuthorization({ sub: "viewer-demo", role: "viewer", name: "Siti Rahma" });

/** `/api/v1` has the same handlers again. */
const isApi = (path: string) => path.startsWith("/api/") && !path.startsWith("/api/v1/");
const mocked = handlers.flatMap((handler) => {
  const { method, path } = handler.info as { method?: unknown; path?: unknown };
  return typeof method === "string" && typeof path === "string" && isApi(path) ? [`${method} ${path.slice(4)}`] : [];
});
/** Names of parameters differ, `/uploads` stands for `/uploads/`. */
const same = (route: string) => route.replace(/:\w+/g, ":x").replace(/\/$/, "");
const realRoutes = new Map(real.routes.map((route) => [same(route), route]));

describe("the mocks", () => {
  const server = setupServer(...handlers);
  const seen = new Map<string, { status: Set<number>; body: Shape | null }>();
  beforeAll(() => {
    // The mocks look for the File that their request makes, which is that of Node here.
    vi.stubGlobal("File", NodeFile);
    server.listen({ onUnhandledRequest: "error" });
  });
  beforeEach(() => window.localStorage.setItem("petakeu.mock-session", JSON.stringify({ sub: "admin-demo", role: "admin", email: "admin@contoh.go.id", name: "Dewi Lestari" })));
  afterAll(() => {
    server.close();
    vi.unstubAllGlobals();
  });

  async function call<T = { id: string }>(who: string | null, route: string, { params = {}, query = "", body, file }: { params?: Record<string, string>; query?: string; body?: unknown; file?: string } = {}): Promise<T> {
    const [method, path] = route.split(" ");
    const address = path.replace(/:(\w+)/g, (_match, name: string) => encodeURIComponent(params[name] ?? `missing-${name}`));
    const response = await fetch(`http://localhost/api${address}${query && `?${query}`}`, {
      method,
      headers: { ...(who ? { authorization: who } : {}), ...(file ? { "content-type": "multipart/form-data; boundary=batas" } : body === undefined ? {} : { "content-type": "application/json" }) },
      // By hand: the FormData of jsdom does not go through the fetch of Node.
      body: file ? `--batas\r\ncontent-disposition: form-data; name="file"; filename="${file}"\r\ncontent-type: application/octet-stream\r\n\r\nx\r\n--batas--\r\n` : body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${route} answered ${response.status}: ${text.slice(0, 300)}`);
    const key = realRoutes.get(same(route)) ?? route;
    const before = seen.get(key);
    if (real.answers[key]) {
      const shape = text ? shapeOf(JSON.parse(text)) : null;
      seen.set(key, { status: new Set([...(before?.status ?? []), response.status]), body: before?.body && shape ? merge(before.body, shape) : (shape ?? before?.body ?? null) });
      const answer = text ? (JSON.parse(text) as { data?: T }) : undefined;
      return (answer?.data ?? answer) as T;
    }
    return undefined as T;
  }

  it("exist only for what the server really has", () => {
    expect(mocked.length).toBeGreaterThan(100);
    expect(mocked.filter((route) => !realRoutes.has(same(route)))).toEqual([]);
  });

  it("answer as the server does", async () => {
    const [province] = await call<Array<{ id: string }>>(viewer, "GET /regions");
    const [period] = await call<string[]>(viewer, "GET /geo/periods");
    const map = await call<unknown>(viewer, "GET /geo/choropleth", { query: `period=${period}&cmp=yoy` });
    const regionId = /"(?:regionId|id)":"([^"]+)"/.exec(JSON.stringify(map))![1];
    for (const who of [viewer, null]) {
      await call(who, "GET /geo/choropleth", { query: `period=${period}&level=1&cmp=mom` });
      await call(who, "GET /geo/boundaries", { query: "level=1" });
      await call(who, "GET /meta/freshness");
      await call(who, "GET /revenue-types");
    }
    for (const path of ["/rankfin/league", "/defisitwatch/watchlist"]) await call(viewer, `GET ${path}`, { query: `periode=${period}` });
    await call(viewer, "GET /meta/health");
    const range = `from=${period.slice(0, 4)}-01&to=${period}&period=${period}`;
    await call(viewer, "GET /analytics/overview", { query: `${range}&cmp=yoy` });
    await call(viewer, "GET /analytics/reporting-matrix", { query: range });
    await call(viewer, "GET /analytics/overview", { query: `from=${period}&to=${period}&period=${period}&provinceIds=${province.id}` });
    await call(viewer, "GET /analytics/forecast", { query: `period=${period}` });
    await call(viewer, "GET /analytics/targets", { query: `period=${period}` });
    await call(operator, "POST /analytics/targets", { body: { regionId, period, revenueType: "pkb", target: 5_000_000 } });
    const cell = { params: { regionId, period } };
    await call(operator, "PUT /analytics/reporting-matrix/:regionId/:period/note", { ...cell, body: { note: "Menunggu bukti setor" } });
    await call(viewer, "GET /analytics/reporting-matrix/:regionId/:period", cell);
    await call(operator, "DELETE /analytics/reporting-matrix/:regionId/:period/note", cell);

    const { uploadId } = await call<{ uploadId: string }>(operator, "POST /uploads", { file: "setoran.xlsx" });
    const upload = { params: { id: uploadId } };
    await call(operator, "GET /uploads/:id", upload);
    const rows = await call<Array<{ rowId: string; status: string; findings: Array<{ id: string; severity: string }> }>>(operator, "GET /uploads/:id/rows", upload);
    await call(operator, "PATCH /uploads/:id/rows/:rowId", { params: { id: uploadId, rowId: rows[0].rowId }, body: { grossAmount: "1.500.000.000" } });
    await call(operator, "GET /uploads/:id/rows", upload);
    await call(operator, "POST /uploads/:id/confirm", { ...upload, body: { acknowledgedWarningIds: rows.flatMap(({ findings }) => findings.filter(({ severity }) => severity === "warning").map(({ id }) => id)) } });
    await call(operator, "POST /approvals/uploads/:uploadId/submit", { params: { uploadId }, body: {} });
    await call(operator, "GET /uploads/:id", upload);
    await call(operator, "GET /uploads");
    const { uploadId: other } = await call<{ uploadId: string }>(operator, "POST /uploads", { file: "lain.xlsx" });
    await call(operator, "POST /uploads/:id/cancel", { params: { id: other } });

    const workflows = await call<Array<{ id: string; uploadId: string }>>(admin, "GET /approvals");
    const workflow = { params: { workflowId: workflows.find((item) => item.uploadId === uploadId)!.id } };
    await call(admin, "POST /approvals/uploads/:workflowId/review", { ...workflow, body: { notes: "Sudah dicocokkan" } });
    await call(admin, "POST /approvals/uploads/:workflowId/approve", workflow);
    await call(admin, "POST /approvals/uploads/:workflowId/publish", workflow);
    await call(viewer, "GET /approvals/uploads/:workflowId", workflow);
    await call(admin, "POST /approvals/periods/:period/lock", { params: { period }, body: { reason: "Sudah diaudit" } });
    await call(viewer, "GET /approvals/periods/locks");
    await call(admin, "POST /approvals/periods/:period/unlock", { params: { period }, body: { reason: "Ada koreksi" } });

    const template = { name: "Kop dinas", description: "Untuk pimpinan", layout: [{ id: "a", type: "heatmap-snapshot", title: "Peta" }], branding: { documentTitle: "", instansiName: "Bapenda", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", pejabatName: "Sari", pejabatNIP: "1", includeAnnexes: true } };
    const { id: templateId } = await call(admin, "POST /report-templates", { body: template });
    await call(operator, "GET /report-templates");
    await call(operator, "GET /report-templates/:id", { params: { id: templateId } });
    await call(admin, "PUT /report-templates/:id", { params: { id: templateId }, body: { ...template, description: null } });
    await call(operator, "GET /report-templates/preview-data", { query: `period=${period}` });
    await call("Bearer contoh", "GET /print/report");
    const { jobId } = await call<{ jobId: string }>(operator, "POST /reports/export", { body: { format: "excel", from: period, to: period, regionIds: [regionId], templateId } });
    await call(operator, "GET /reports/:id", { params: { id: jobId } });
    await call(operator, "POST /reports/:id/repeat", { params: { id: jobId } });
    const plan = { name: "Bulanan", cadence: "monthly", day: 5, time: "07:30", timezone: "Asia/Jakarta", recipients: ["a@contoh.go.id"], format: "pdf", regionIds: [regionId], provinceIds: [province.id], revenueTypes: ["pkb"], rankingCriterion: "total", amountBasis: "gross", reportType: "full", templateId, enabled: true };
    const { id: scheduleId } = await call(operator, "POST /report-schedules", { body: plan });
    await call(operator, "PUT /report-schedules/:id", { params: { id: scheduleId }, body: { ...plan, templateId: null } });
    await call(operator, "POST /report-schedules/:id/run", { params: { id: scheduleId } });
    await call(operator, "GET /report-schedules");
    await call(operator, "GET /reports");
    await call(operator, "DELETE /report-schedules/:id", { params: { id: scheduleId } });
    await call(admin, "DELETE /report-templates/:id", { params: { id: templateId } });

    const alerts = await call<Array<{ id: string; status: string }>>(viewer, "GET /alerts");
    const alert = { params: { id: alerts.find(({ status }) => status === "open")!.id } };
    const [assignee] = await call<Array<{ id: string }>>(operator, "GET /alerts/:id/assignees", alert);
    await call(operator, "POST /alerts/:id/assign", { ...alert, body: { userId: assignee.id } });
    await call(operator, "POST /alerts/:id/acknowledge", { ...alert, body: { note: "Sudah ditelepon" } });
    await call(operator, "POST /alerts/:id/reopen", { ...alert, body: {} });
    await call(viewer, "POST /alerts/read", { body: {} });
    await call(operator, "GET /notifications/summary");
    await call(operator, "GET /notifications");
    await call(operator, "POST /notifications/read", { body: {} });
    await call(operator, "GET /notifications/preferences");
    await call(operator, "PUT /notifications/preferences/:kind", { params: { kind: "approval" }, body: { inApp: true, email: false } });
    const { id: viewId } = await call(operator, "POST /saved-views", { body: { page: "map", name: "Kudus", params: { period }, visibility: "private" } });
    await call(operator, "PATCH /saved-views/:id", { params: { id: viewId }, body: { visibility: "team" } });
    await call(viewer, "GET /saved-views");
    await call(operator, "DELETE /saved-views/:id", { params: { id: viewId } });

    const rule = { revenueType: "pkb", regionId: province.id, rate: 0.2, effectiveFrom: "2026-01", effectiveTo: null, reason: "Perda nomor 5" };
    await call(admin, "POST /fiscal-rules/preview", { body: rule });
    const { id: ruleId } = await call(admin, "POST /fiscal-rules", { body: rule });
    await call(admin, "POST /fiscal-rules/:id/end", { params: { id: ruleId }, body: { effectiveTo: "2026-06", reason: "Dicabut" } });
    await call(viewer, "GET /fiscal-rules");
    const { aliasId } = await call<{ aliasId: string }>(operator, "POST /region-aliases", { body: { alias: "Bentuk Uji", regionId } });
    await call(viewer, "GET /region-aliases");
    await call(admin, "PATCH /region-aliases/:aliasId", { params: { aliasId }, body: { alias: "Bentuk Uji Baru", regionId } });
    await call(admin, "DELETE /region-aliases/:aliasId", { params: { aliasId } });
    const { apiKey } = await call<{ apiKey: { id: string } }>(admin, "POST /api-keys", { body: { name: "SIPD", permissions: ["revenue:read"], regionIds: [regionId], expiresInDays: 30, requestsPerMinute: 60 } });
    await call(admin, "GET /api-keys");
    await call(admin, "DELETE /api-keys/:id", { params: { id: apiKey.id } });
    const { webhook } = await call<{ webhook: { id: string } }>(admin, "POST /webhooks", { body: { name: "SIPD", url: "https://contoh.go.id/masuk" } });
    await call(admin, "POST /webhooks/:id/ping", { params: { id: webhook.id } });
    await call(admin, "GET /webhooks");
    await call(admin, "DELETE /webhooks/:id", { params: { id: webhook.id } });
    const [first, second] = await call<Array<{ id: string; kind: string }>>(admin, "GET /failed-work");
    await call(admin, "POST /failed-work/:kind/:id/retry", { params: first });
    await call(admin, "DELETE /failed-work/:kind/:id", { params: second });
    await call(admin, "POST /failed-work/retry");
    await call(admin, "GET /audit-logs");

    await call(admin, "POST /users/invites", { body: { email: "baru@contoh.go.id", name: "Baru", role: "operator", regionIds: [regionId] } });
    const [invite] = await call<Array<{ id: string }>>(admin, "GET /users/invites");
    await call(admin, "POST /users/invites/:id/renew", { params: { id: invite.id } });
    await call(admin, "DELETE /users/invites/:id", { params: { id: invite.id } });
    const person = { params: { id: (await call<Array<{ id: string }>>(admin, "GET /users")).find(({ id }) => id !== "admin-demo")!.id } };
    await call(admin, "PATCH /users/:id", { ...person, body: { role: "viewer" } });
    await call(admin, "PUT /users/:id/regions", { ...person, body: { regionIds: [regionId] } });
    await call(admin, "POST /users/:id/end-sessions", person);
    await call(admin, "POST /users/:id/reset-two-factor", person);
    await call(admin, "POST /users/:id/reset-password", person);

    await call(null, "GET /auth/options");
    await call(null, "POST /auth/invite", { body: { token: "invite-ok" } });
    await call(null, "POST /auth/accept-invite", { body: { token: "invite-ok", name: "Baru", password: MOCK_PASSWORD } });
    await call(null, "POST /auth/login", { body: { email: "bendahara@contoh.go.id", password: MOCK_PASSWORD } });
    await call(null, "POST /auth/second-factor", { body: { challenge: "bendahara-demo", code: MOCK_CODE } });
    await call(null, "POST /auth/login", { body: { email: "operator@contoh.go.id", password: MOCK_PASSWORD } });
    await call(null, "POST /auth/refresh");
    await call(operator, "GET /me");
    await call(operator, "PATCH /me", { body: { name: "Budi" } });
    const sessions = await call<Array<{ id: string; current: boolean }>>(operator, "GET /auth/sessions");
    await call(operator, "DELETE /auth/sessions/:id", { params: { id: sessions.find(({ current }) => !current)!.id } });
    await call(operator, "GET /auth/two-factor");
    await call(operator, "POST /auth/two-factor/setup", { body: { password: MOCK_PASSWORD } });
    await call(operator, "POST /auth/two-factor/enable", { body: { token: "setup", code: MOCK_CODE } });
    await call(operator, "POST /auth/two-factor/recovery-codes", { body: { code: MOCK_CODE } });
    await call(operator, "POST /auth/two-factor/recovery-codes/kept");
    await call(operator, "POST /auth/two-factor/disable", { body: { code: MOCK_CODE } });
    await call(operator, "POST /auth/change-password", { body: { currentPassword: MOCK_PASSWORD, newPassword: "trombon senja lumut" } });
    await call(null, "POST /auth/forgot-password", { body: { email: "operator@contoh.go.id" } });
    await call(null, "POST /auth/reset-password", { body: { token: "reset-ok", password: "trombon senja lumut" } });
    await call(operator, "POST /auth/logout");
    await call(null, "POST /auth/refresh");
    await call(operator, "POST /auth/logout-all");

    const wrong = [...seen].flatMap(([route, { status, body }]) => {
      const answer = real.answers[route];
      const found = [...status].filter((code) => !answer.status.includes(code)).map((code) => `${route} answers ${code}, not ${answer.status.join(" or ")}`);
      if (!body || !answer.body) return body === answer.body ? found : [...found, `${route} ${body ? "has a body" : "has no body"}`];
      return [...found, ...differences(body, unpack(answer.body)).map((difference) => `${route}: ${difference}`)];
    });
    expect(wrong).toEqual([]);
    // Every mock was asked, so that a new one cannot stay out of this.
    const asked = new Set([...seen.keys()].map(same));
    expect(mocked.filter((route) => real.answers[realRoutes.get(same(route)) ?? ""] && !asked.has(same(route)))).toEqual([]);
  });
});
