import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, expect, describe, it, vi } from 'vitest';

import { differences, merge, neverFilled, pack, shapeOf, unpack, type PackedShape, type Shape } from '../../../../scripts/lib/json-shape.mjs';
import { getPgPool } from '../db/postgres';
import { generateReport } from '../jobs/report-worker';
import { createApp } from '../server';
import { evaluateAlerts } from '../services/alert-service';
import { signPrintToken } from '../services/report-content-service';
import { initStorage } from '../services/storage-service';
import { sendDueWebhooks } from '../services/webhook-service';
import { Browser, PASSWORD, tokenIn } from '../test-utils/browser';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, testAccount } from '../test-utils/integration';
import { regionId, resetRevenue, workOn, workbook } from '../test-utils/revenue-fixtures';
import { servedRoutes } from '../test-utils/routes';
import { totpCode, totpStep } from '../utils/totp';

import type { AppServer, IntegrationGate } from '../test-utils/integration';
import type { ReportJobData } from '../types/report';
import type { Job } from 'bullmq';

/** What the browser tests of the web app believe about this API: `apps/web/src/mocks/__tests__/api-contract.test.ts`. */
const FILE = path.resolve(__dirname, '../../../web/src/test/api-shapes.json');

/** Not recorded, and why. A new route belongs here or in the journey below. */
const NOT_RECORDED: Record<string, string> = {
  'GET /uploads/template': 'a file',
  'GET /uploads/:id/file': 'a file',
  'GET /reports/:id/file': 'a file',
  'GET /audit-logs/export': 'a file',
  'POST /auth/oidc/start': 'needs an identity provider: oidc.integration.test.ts',
  'POST /auth/oidc/finish': 'needs an identity provider: oidc.integration.test.ts',
};

/** Lists that have nothing in them at that moment. */
const ALWAYS_EMPTY = ['POST /webhooks/: .data.webhook.deliveries[]'];
/** Fields that hold whatever the file, the page or the audited request had. */
const ANYTHING = new Set(['rawValues', 'params', 'details']);

function withoutContents(shape: Shape): Shape {
  return {
    ...shape,
    ...(shape.items ? { items: withoutContents(shape.items) } : {}),
    ...(shape.values ? { values: withoutContents(shape.values) } : {}),
    ...(shape.keys ? { keys: Object.fromEntries(Object.entries(shape.keys).map(([key, field]) => [key, ANYTHING.has(key) ? { types: ['any'] } : withoutContents(field)])) } : {}),
  };
}

interface Recorded {
  status: number[];
  /** Null: no body. */
  body: Shape | null;
}
type Params = Record<string, string>;
interface Options {
  params?: Params;
  query?: string;
  body?: unknown;
  form?: FormData;
}

describe('the shapes of the answers', { timeout: 120_000 }, () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  const recorded: Record<string, Recorded> = {};

  function record(route: string, status: number, body: unknown) {
    if (!servedRoutes().includes(route)) throw new Error(`${route} is no route`);
    const before = recorded[route];
    const shape = body === undefined ? null : withoutContents(shapeOf(body));
    recorded[route] = {
      status: [...new Set([...(before?.status ?? []), status])].sort(),
      body: before?.body && shape ? merge(before.body, shape) : (shape ?? before?.body ?? null),
    };
  }

  /** Sends what the web app sends, and writes down what comes back. */
  async function call<T = Record<string, unknown>>(header: string | null, route: string, { params = {}, query, body, form }: Options = {}): Promise<T> {
    const [method, pattern] = route.split(' ');
    const address = pattern.replace(/\/$/, '').replace(/:(\w+)/g, (_match, name: string) => params[name] ?? `missing-${name}`);
    const response = await fetch(`${app.baseUrl}/api${address}${query ? `?${query}` : ''}`, {
      method,
      headers: { ...(header ? { authorization: header } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${route} answered ${response.status}: ${text.slice(0, 400)}`);
    const answer = text ? (JSON.parse(text) as { data?: T }) : undefined;
    record(route, response.status, answer);
    // A new upload answers without "data" around it.
    return (answer?.data ?? answer) as T;
  }

  /** The same for the account itself, whose requests carry cookies. */
  async function send(browser: Browser, route: string, body?: unknown, params: Params = {}) {
    const [method, pattern] = route.split(' ');
    const answer = await browser.send(method, pattern.replace(/\/$/, '').replace(/:(\w+)/g, (_match, name: string) => params[name]), body);
    if (answer.status >= 300) throw new Error(`${route} answered ${answer.status}: ${JSON.stringify(answer.body)}`);
    record(route, answer.status, answer.status === 204 ? undefined : answer.body);
    return answer.body.data as Record<string, string> & { twoFactor?: { challenge: string }; user: { id: string }; recoveryCodes: string[] };
  }

  const upload = async (header: string, name: string, rows: unknown[][]) => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(await workbook(rows))]), name);
    const { uploadId } = await call<{ uploadId: string }>(header, 'POST /uploads/', { form });
    await workOn(uploadId);
    return uploadId;
  };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('WEBHOOK_PRIVATE_HOSTS', '127.0.0.1');
    // Three of 514 regions report here.
    vi.stubEnv('ALERTS_MIN_COVERAGE', '0');
    vi.stubEnv('REPORT_SCHEDULE_RECIPIENT_DOMAINS', 'integration.invalid');
    // It may be the first test on a new server, where nobody has made the buckets yet.
    await initStorage();
    app = await listenApp(await createApp());
    await resetRevenue();
    await getPgPool().query('TRUNCATE saved_views, report_templates, report_schedules, notifications, outgoing_mails, api_keys, webhooks CASCADE');
  });
  afterAll(async () => {
    if (app) await closeServer(app.server);
    vi.unstubAllEnvs();
    if (gate.available) {
      await getPgPool().query('TRUNCATE saved_views, report_templates, report_schedules, notifications, outgoing_mails, api_keys, webhooks CASCADE');
      await getPgPool().query("DELETE FROM region_aliases WHERE alias LIKE 'Bentuk%'");
      await resetRevenue();
      await removeTestAccounts();
    }
    await closeIntegrationClients();
  });

  async function figures() {
    const [admin, operator, viewer] = [await testAccount('admin', 'Dewi Lestari'), await testAccount('operator', 'Budi Santoso'), await testAccount('viewer', 'Tono')];
    const [kudus, makassar, jateng] = await Promise.all(['3319', '7371', '33'].map(regionId));
    const months = Array.from({ length: 41 }, (_, index) => `${2023 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`);
    const header = ['Kode BPS', 'Wilayah', 'Periode', 'Jenis', 'Nominal', 'Target', 'Sumber'];
    const plainHeader = ['Provinsi', 'Kabupaten/Kota', 'Periode', 'Nominal', 'Target'];

    // Three years and a bit, then a last month that is much lower and partly missing.
    const all = await upload(operator.header, 'setoran.xlsx', [header, ...months.flatMap((month, index) => [
      ['3319', 'Kabupaten Kudus', month, 'PKB', index === 40 ? 5_000_000 : 900_000_000 + index * 1_000_000, 950_000_000, 'Bank'],
      ['3319', 'Kabupaten Kudus', month, 'BPHTB', 100_000_000 + index * 1_000_000, 120_000_000, 'Bank'],
      ...(index === 40 ? [] : [['7371', 'Kota Makassar', month, 'PKB', 700_000_000 + index * 2_000_000, 710_000_000, '']]),
      // Without its name, which asks for approval.
      ['3318', '', month, 'PKB', index % 5 === 0 ? 0 : 300_000_000, '', ''],
    ])]);
    const seen = async (id: string) => (await getPgPool().query<{ id: string }>("SELECT id::text FROM upload_validation_findings WHERE upload_id = $1 AND severity = 'warning'", [id])).rows.map((row) => row.id);
    await call(operator.header, 'GET /uploads/:id', { params: { id: all } });
    await call(operator.header, 'POST /uploads/:id/confirm', { params: { id: all }, body: { acknowledgedWarningIds: await seen(all) } });
    await call(operator.header, 'GET /uploads/:id/rows', { params: { id: all }, query: 'pageSize=200' });
    await call(operator.header, 'POST /approvals/uploads/:uploadId/submit', { params: { uploadId: all }, body: {} });
    await call(operator.header, 'GET /uploads/:id', { params: { id: all } });

    // One with mistakes, to correct.
    const wrong = await upload(operator.header, 'salah.xlsx', [header.slice(0, 5), ['3319', 'Kabupaten Kudus', '2026-05', 'PKB', 8_000_000], ['3318', '', '2026-05', 'PKB', 'banyak'], ['9999', 'Atlantis', '2026-13', 'PKB', 5]]);
    const rows = await call<Array<{ id: string; rowNumber: number }>>(operator.header, 'GET /uploads/:id/rows', { params: { id: wrong }, query: 'pageSize=50' });
    const row = { params: { id: wrong, rowId: rows[1].id } };
    await call(operator.header, 'PATCH /uploads/:id/rows/:rowId', { ...row, body: { grossAmount: 5_000_000 } });
    await call(operator.header, 'GET /uploads/:id/rows', { params: { id: wrong } });
    await call(operator.header, 'POST /uploads/:id/cancel', { params: { id: wrong } });
    const plain = await upload(operator.header, 'polos.xlsx', [plainHeader, ['Jawa Tengah', 'Kabupaten Jepara', '2026-05', 8_000_000, 9_000_000], ['Jawa Tengah', 'Kab. Jepra', '2026-04', 8_000_000, 9_000_000]]);
    const [good] = await call<Array<{ id: string }>>(operator.header, 'GET /uploads/:id/rows', { params: { id: plain } });
    await call(operator.header, 'PATCH /uploads/:id/rows/:rowId', { params: { id: plain, rowId: good.id }, body: { grossAmount: 7_000_000 } });
    const empty = await upload(operator.header, 'kosong.xlsx', [['Bukan', 'apa-apa']]);
    await call(operator.header, 'GET /uploads/:id', { params: { id: empty } });
    await call(operator.header, 'GET /uploads/', { query: 'pageSize=20' });

    // Drafts only come from databases of earlier versions; now a workflow starts with submitting.
    await getPgPool().query('INSERT INTO approval_workflows(upload_id) VALUES ($1)', [wrong]);
    const workflow = (await call<Array<{ id: string; uploadId: string }>>(operator.header, 'GET /approvals/')).find((item) => item.uploadId === all)!;
    const inReview = { params: { workflowId: workflow.id } };
    await call(viewer.header, 'GET /approvals/uploads/:workflowId', inReview);
    await call(admin.header, 'POST /approvals/uploads/:workflowId/review', { ...inReview, body: { notes: 'Sudah dicocokkan dengan rekening koran' } });
    await call(admin.header, 'POST /approvals/uploads/:workflowId/approve', inReview);
    await call(admin.header, 'POST /approvals/uploads/:workflowId/publish', inReview);
    await call(viewer.header, 'GET /approvals/uploads/:workflowId', inReview);
    await call(admin.header, 'GET /approvals/');
    await call(admin.header, 'POST /approvals/periods/:period/lock', { params: { period: '2025-01' }, body: { reason: 'Sudah diaudit' } });
    await call(viewer.header, 'GET /approvals/periods/locks');
    await call(admin.header, 'POST /approvals/periods/:period/unlock', { params: { period: '2025-01' }, body: { reason: 'Ada koreksi' } });
    return { admin, operator, viewer, kudus, makassar, jateng, months };
  }

  it('are those that the web app is tested against', async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const { admin, operator, viewer, kudus, makassar, jateng } = await figures();
    const LAST = '2026-05';
    const range = 'from=2026-01&to=2026-05&period=2026-05';

    // Map and analysis, for people and for visitors.
    for (const who of [viewer.header, null]) {
      await call(who, 'GET /regions/');
      await call(who, 'GET /geo/periods');
      await call(who, 'GET /geo/choropleth', { query: `period=${LAST}&cmp=yoy` });
      await call(who, 'GET /geo/choropleth', { query: 'period=2026-04&level=1&cmp=mom' });
      await call(who, 'GET /geo/boundaries', { query: 'level=1' });
      await call(who, 'GET /rank', { query: `period=${LAST}` });
      await call(who, 'GET /surplus-defisit', { query: `periode=${LAST}` });
      await call(who, 'GET /rankfin/league', { query: `periode=${LAST}` });
      await call(who, 'GET /defisitwatch/watchlist', { query: `periode=${LAST}` });
      await call(who, 'GET /meta/freshness');
      await call(who, 'GET /revenue-types/');
    }
    await call(viewer.header, 'GET /regions/:id/summary', { params: { id: kudus }, query: 'from=2026-01&to=2026-05' });
    await call(viewer.header, 'GET /defisitwatch/daerah/:id/penjelasan', { params: { id: kudus }, query: `periode=${LAST}` });
    await call(viewer.header, 'GET /meta/health');
    await call(viewer.header, 'GET /analytics/overview', { query: `from=2026-01&to=2026-04&period=2026-04&cmp=yoy&provinceIds=${jateng}&revenueTypes=pkb` });
    await call(viewer.header, 'GET /analytics/overview', { query: 'from=2025-01&to=2025-03&period=2025-03' });
    // Nobody has targets for this type, or reports it.
    await call(viewer.header, 'GET /analytics/overview', { query: `${range}&revenueTypes=bbnkb` });
    await call(viewer.header, 'GET /analytics/rankings', { query: `${range}&provinceIds=${jateng}&revenueTypes=pkb` });
    await call(viewer.header, 'GET /analytics/reporting-matrix', { query: range });
    await call(viewer.header, 'GET /analytics/forecast', { query: `period=${LAST}` });
    await call(viewer.header, 'GET /analytics/targets', { query: `period=${LAST}` });
    await call(operator.header, 'POST /analytics/targets', { body: { regionId: makassar, period: LAST, revenueType: 'pkb', target: 5_000_000 } });
    for (const period of ['06', '07', '08', '09', '10', '11', '12']) for (const revenueType of ['pkb', 'bphtb']) await call(operator.header, 'POST /analytics/targets', { body: { regionId: kudus, period: `2026-${period}`, revenueType, target: 1_000_000_000 } });
    const cell = { params: { regionId: kudus, period: LAST } };
    await call(viewer.header, 'GET /analytics/reporting-matrix/:regionId/:period', cell);
    await call(operator.header, 'PUT /analytics/reporting-matrix/:regionId/:period/note', { ...cell, body: { note: 'Menunggu bukti setor' } });
    await call(viewer.header, 'GET /analytics/reporting-matrix/:regionId/:period', cell);
    await call(viewer.header, 'GET /analytics/overview', { query: range });
    await call(viewer.header, 'GET /analytics/reporting-matrix/:regionId/:period', { params: { regionId: await regionId('3318'), period: '2026-01' } });
    await call(viewer.header, 'GET /analytics/forecast', { query: 'period=2026-04' });
    await call(operator.header, 'DELETE /analytics/reporting-matrix/:regionId/:period/note', cell);

    // Reports, their templates and schedules.
    const template = { name: 'Kop dinas', description: 'Untuk pimpinan', layout: [{ id: 'a', type: 'heatmap-snapshot', title: 'Peta' }, { id: 'b', type: 'custom-text', title: 'Catatan', text: 'Halo' }], branding: { instansiName: 'Bapenda', pejabatName: 'Sari', pejabatNIP: '1', includeAnnexes: true } };
    const { id: templateId } = await call<{ id: string }>(admin.header, 'POST /report-templates/', { body: template });
    await call(operator.header, 'GET /report-templates/');
    await call(operator.header, 'GET /report-templates/:id', { params: { id: templateId } });
    await call(admin.header, 'PUT /report-templates/:id', { params: { id: templateId }, body: { ...template, description: null } });
    // The first month has nothing before it, the one before that nothing at all.
    for (const period of [LAST, '2023-01', '2022-12']) await call(operator.header, 'GET /report-templates/preview-data', { query: `period=${period}` });
    const wanted = { format: 'excel', from: '2026-01', to: LAST, regionIds: [jateng, makassar], provinceIds: [jateng, await regionId('73')], revenueTypes: ['pkb'], templateId };
    const { jobId } = await call<{ jobId: string }>(operator.header, 'POST /reports/export', { body: wanted });
    await call(operator.header, 'GET /reports/:id', { params: { id: jobId } });
    await getPgPool().query("UPDATE report_jobs SET status = 'processing' WHERE id = $1", [jobId]);
    await call(`Bearer ${signPrintToken(jobId)}`, 'GET /print/report');
    await getPgPool().query("UPDATE report_jobs SET status = 'queued' WHERE id = $1", [jobId]);
    // One without targets, one with nothing before it.
    for (const wanting of [{ period: LAST, revenueTypes: ['bbnkb'] }, { period: '2023-01' }]) {
      const { jobId: plain } = await call<{ jobId: string }>(operator.header, 'POST /reports/export', { body: { format: 'pdf', regionIds: [jateng], ...wanting } });
      await getPgPool().query("UPDATE report_jobs SET status = 'processing' WHERE id = $1", [plain]);
      await call(`Bearer ${signPrintToken(plain)}`, 'GET /print/report');
      await getPgPool().query("UPDATE report_jobs SET status = 'queued' WHERE id = $1", [plain]);
    }
    await generateReport({ id: jobId, data: { reportId: jobId } } as unknown as Job<ReportJobData>);
    await call(operator.header, 'GET /reports/:id', { params: { id: jobId } });
    await call(operator.header, 'POST /reports/:id/repeat', { params: { id: jobId } });
    const plan = { name: 'Bulanan', cadence: 'monthly', day: 5, time: '07:30', timezone: 'Asia/Jakarta', recipients: [operator.email], format: 'pdf', regionIds: [kudus], provinceIds: [jateng], revenueTypes: ['pkb'], templateId };
    const { id: scheduleId } = await call<{ id: string }>(operator.header, 'POST /report-schedules/', { body: plan });
    const planned = { params: { id: scheduleId } };
    await call(operator.header, 'GET /report-schedules/');
    await call(operator.header, 'PUT /report-schedules/:id', { ...planned, body: { ...plan, name: 'Mingguan', cadence: 'weekly', templateId: null } });
    await call(operator.header, 'POST /report-schedules/:id/run', planned);
    await call(operator.header, 'GET /report-schedules/');
    await call(operator.header, 'GET /reports/');
    await call(operator.header, 'DELETE /report-schedules/:id', planned);
    await call(admin.header, 'DELETE /report-templates/:id', { params: { id: templateId } });

    // What waits for somebody.
    await evaluateAlerts(LAST);
    const [alert] = await call<Array<{ id: string }>>(viewer.header, 'GET /alerts/');
    const about = { params: { id: alert.id } };
    await call(operator.header, 'GET /alerts/:id/assignees', about);
    await call(operator.header, 'POST /alerts/:id/assign', { ...about, body: { userId: operator.id } });
    await call(operator.header, 'POST /alerts/:id/acknowledge', { ...about, body: { note: 'Sudah ditelepon' } });
    await call(viewer.header, 'GET /alerts/');
    await call(operator.header, 'POST /alerts/:id/reopen', { ...about, body: {} });
    await call(viewer.header, 'POST /alerts/read', { body: { ids: [alert.id] } });
    await call(operator.header, 'GET /notifications/summary');
    await call(operator.header, 'GET /notifications/');
    await call(admin.header, 'GET /notifications/');
    await call(operator.header, 'POST /notifications/read', { body: {} });
    await call(operator.header, 'GET /notifications/');
    await call(operator.header, 'GET /notifications/preferences');
    await call(operator.header, 'PUT /notifications/preferences/:kind', { params: { kind: 'approval' }, body: { inApp: true, email: false } });

    const { id: viewId } = await call<{ id: string }>(operator.header, 'POST /saved-views/', { body: { page: 'map', name: 'Kudus', params: { period: LAST, region: 'Kabupaten Kudus' } } });
    await call(operator.header, 'PATCH /saved-views/:id', { params: { id: viewId }, body: { visibility: 'team' } });
    await call(viewer.header, 'GET /saved-views/');
    await call(operator.header, 'DELETE /saved-views/:id', { params: { id: viewId } });

    // Administration.
    const rule = { revenueType: 'pkb', regionId: jateng, rate: 0.2, effectiveFrom: '2026-01', effectiveTo: '2026-12', reason: 'Perda nomor 5' };
    await call(admin.header, 'POST /fiscal-rules/preview', { body: rule });
    await call(admin.header, 'POST /fiscal-rules/', { body: rule });
    const created = await call<{ id: string }>(admin.header, 'POST /fiscal-rules/', { body: { ...rule, revenueType: null, regionId: kudus, effectiveTo: null } });
    await call(admin.header, 'POST /fiscal-rules/:id/end', { params: { id: created.id }, body: { effectiveTo: '2026-06', reason: 'Dicabut' } });
    const typed = await call<{ id: string }>(admin.header, 'POST /fiscal-rules/', { body: { ...rule, revenueType: 'bphtb', effectiveTo: null } });
    await call(admin.header, 'POST /fiscal-rules/:id/end', { params: { id: typed.id }, body: { effectiveTo: '2026-06', reason: 'Dicabut' } });
    await call(viewer.header, 'GET /fiscal-rules/');
    const alias = await call<{ id: string }>(operator.header, 'POST /region-aliases/', { body: { alias: 'Bentuk Kudus', regionId: kudus } });
    await call(viewer.header, 'GET /region-aliases/');
    await call(admin.header, 'PATCH /region-aliases/:aliasId', { params: { aliasId: alias.id }, body: { alias: 'Bentuk Kudus Baru', regionId: kudus } });
    await call(admin.header, 'DELETE /region-aliases/:aliasId', { params: { aliasId: alias.id } });
    const { apiKey, key } = await call<{ apiKey: { id: string }; key: string }>(admin.header, 'POST /api-keys/', { body: { name: 'SIPD', permissions: ['revenue:read'], regionIds: [kudus], expiresInDays: 30 } });
    await call(admin.header, 'GET /api-keys/');
    await fetch(`${app.baseUrl}/api/integration/v1/revenue?from=2025-01&to=2025-02`, { headers: { authorization: `Bearer ${key}` } });
    await call(admin.header, 'GET /api-keys/');
    await call(admin.header, 'DELETE /api-keys/:id', { params: { id: apiKey.id } });
    await call(admin.header, 'GET /api-keys/');
    const { webhook } = await call<{ webhook: { id: string } }>(admin.header, 'POST /webhooks/', { body: { name: 'SIPD', url: 'http://127.0.0.1:9/masuk' } });
    await call(admin.header, 'POST /webhooks/:id/ping', { params: { id: webhook.id } });
    await call(admin.header, 'GET /webhooks/');
    // Nobody listens there.
    await sendDueWebhooks();
    await call(admin.header, 'GET /webhooks/');
    await call(admin.header, 'DELETE /webhooks/:id', { params: { id: webhook.id } });

    const [failedReport] = (await getPgPool().query<{ id: string }>("UPDATE report_jobs SET status = 'failed', system_failure = 'ECONNREFUSED' WHERE status = 'queued' RETURNING id::text")).rows;
    const [failedMail] = (await getPgPool().query<{ id: string }>("INSERT INTO outgoing_mails(kind, recipient, subject, paragraphs, status, attempts, last_error, claimed_at) VALUES ('uji', 'a@contoh.go.id', 'Uji', ARRAY['Halo'], 'unknown', 6, 'ECONNREFUSED', NOW()) RETURNING id::text")).rows;
    await call(admin.header, 'GET /failed-work/');
    await call(admin.header, 'POST /failed-work/:kind/:id/retry', { params: { kind: 'report', id: failedReport.id } });
    await call(admin.header, 'DELETE /failed-work/:kind/:id', { params: { kind: 'mail', id: failedMail.id } });
    await call(admin.header, 'POST /failed-work/retry');

    // Accounts, by invitation, with a second factor.
    await call(admin.header, 'POST /users/invites', { body: { email: 'baru@integration.invalid', name: 'Baru', role: 'operator', regionIds: [kudus] } });
    const inviteOf = async (email: string) => (await call<Array<{ id: string; email: string }>>(admin.header, 'GET /users/invites')).find((invite) => invite.email === email)!.id;
    const { link } = await call<{ link: string }>(admin.header, 'POST /users/invites/:id/renew', { params: { id: await inviteOf('baru@integration.invalid') } });
    const browser = new Browser(app.baseUrl);
    await send(browser, 'GET /auth/options');
    for (const [name, value] of Object.entries({ OIDC_ISSUER_URL: 'http://127.0.0.1:9', OIDC_CLIENT_ID: 'uji', OIDC_CLIENT_SECRET: 'uji', OIDC_ALLOWED_DOMAINS: 'contoh.go.id', OIDC_BUTTON_LABEL: 'SSO' })) vi.stubEnv(name, value);
    await send(browser, 'GET /auth/options');
    vi.stubEnv('OIDC_ISSUER_URL', '');
    await send(browser, 'POST /auth/invite', { token: tokenIn(link) });
    const { user } = await send(browser, 'POST /auth/accept-invite', { token: tokenIn(link), name: 'Baru Sekali', password: PASSWORD });
    await send(browser, 'POST /auth/refresh');
    await send(browser, 'GET /me/');
    await send(browser, 'PATCH /me/', { name: 'Baru Lagi' });
    await send(browser, 'GET /auth/sessions');
    await send(browser, 'GET /auth/two-factor');
    const setup = await send(browser, 'POST /auth/two-factor/setup', { password: PASSWORD });
    /** Each code works once. */
    const code = async () => {
      await getPgPool().query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [user.id]);
      return totpCode(setup.secret, totpStep());
    };
    await send(browser, 'POST /auth/two-factor/enable', { token: setup.token, code: await code() });
    await send(browser, 'GET /auth/two-factor');
    await send(browser, 'POST /auth/two-factor/recovery-codes', { code: await code() });
    await send(browser, 'POST /auth/two-factor/recovery-codes/kept');
    await send(browser, 'POST /auth/logout');
    const email = 'baru@integration.invalid';
    const { twoFactor } = await send(browser, 'POST /auth/login', { email, password: PASSWORD });
    await send(browser, 'POST /auth/second-factor', { challenge: twoFactor!.challenge, code: await code() });
    const other = new Browser(app.baseUrl);
    const step = await other.login(email);
    await other.send('POST', '/auth/second-factor', { challenge: (step.body.data!.twoFactor as { challenge: string }).challenge, code: await code() });
    const sessions = (await browser.send('GET', '/auth/sessions')).body.data as unknown as Array<{ id: string; current: boolean }>;
    await send(browser, 'DELETE /auth/sessions/:sessionId', undefined, { sessionId: sessions.find((session) => !session.current)!.id });
    await send(browser, 'POST /auth/two-factor/disable', { code: await code() });
    await send(browser, 'POST /auth/change-password', { currentPassword: PASSWORD, newPassword: 'trombon senja lumut' });
    await send(browser, 'POST /auth/login', { email, password: 'trombon senja lumut' });
    await send(browser, 'POST /auth/logout-all');
    await send(new Browser(app.baseUrl), 'POST /auth/refresh');
    await send(browser, 'POST /auth/forgot-password', { email });

    const them = { params: { id: user.id } };
    await call(admin.header, 'PATCH /users/:id', { ...them, body: { role: 'viewer' } });
    await call(admin.header, 'PUT /users/:id/regions', { ...them, body: { regionIds: [kudus, makassar] } });
    await call(admin.header, 'POST /users/:id/end-sessions', them);
    await call(admin.header, 'POST /users/:id/reset-two-factor', them);
    const reset = await call<{ link: string }>(admin.header, 'POST /users/:id/reset-password', them);
    await send(new Browser(app.baseUrl), 'POST /auth/reset-password', { token: tokenIn(reset.link), password: PASSWORD });
    await call(admin.header, 'PATCH /users/:id', { ...them, body: { disabled: true } });
    await call(admin.header, 'GET /users/');
    await call(admin.header, 'POST /users/invites', { body: { email: 'batal@integration.invalid', name: 'Batal', role: 'viewer' } });
    await call(admin.header, 'DELETE /users/invites/:id', { params: { id: await inviteOf('batal@integration.invalid') } });
    await call(admin.header, 'GET /audit-logs/', { query: 'limit=100' });
    await call(null, 'POST /client-errors/', { body: { message: 'x is undefined', path: '/map', release: 'uji' } });

    expect(servedRoutes().filter((route) => !recorded[route] && !NOT_RECORDED[route])).toEqual([]);
    // Whether somebody takes jobs out of the queue depends on what else runs here.
    recorded['GET /meta/health'].body!.keys!.data.keys!.checks.keys!.queue.keys!.error = { types: ['string'], optional: true };
    expect(Object.entries(recorded).flatMap(([route, { body }]) => (body ? neverFilled(body).map((list) => `${route}: ${list}`) : [])).sort()).toEqual(ALWAYS_EMPTY);

    const routes = servedRoutes().sort();
    const answers = Object.fromEntries(Object.entries(recorded).sort(([a], [b]) => (a < b ? -1 : 1)).map(([route, { status, body }]) => [route, { status, body: body && pack(body) }]));
    if (process.env.UPDATE_API_SHAPES === '1') writeFileSync(FILE, `${JSON.stringify({ routes, answers }, null, 1)}\n`);
    const committed = JSON.parse(readFileSync(FILE, 'utf8')) as { routes: string[]; answers: Record<string, { status: number[]; body: PackedShape | null }> };
    const changed = Object.entries(recorded).flatMap(([route, now]) => {
      const before = committed.answers[route];
      if (!before) return [`${route} is new`];
      const found = now.status.join() === before.status.join() ? [] : [`${route} answers ${now.status.join()}, not ${before.status.join()}`];
      if (!now.body || !before.body) return now.body === before.body ? found : [...found, `${route} ${now.body ? 'has a' : 'lost its'} body`];
      const was = unpack(before.body);
      return [...found, ...differences(now.body, was).map((change) => `${route}: now ${change}`), ...differences(was, now.body).map((change) => `${route}: before ${change}`)];
    });
    expect({ routes, changed }, 'The API answers differently. If that is intended: UPDATE_API_SHAPES=1, then correct the mocks of the web app').toEqual({ routes: committed.routes, changed: [] });
  });
});
