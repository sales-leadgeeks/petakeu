import { randomUUID } from 'node:crypto';

import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { getS3Client } from '../db/minio';
import { invalidateCaches } from '../db/redis';
import { generateReport } from '../jobs/report-worker';
import { API_ROUTERS } from '../routes/v1';
import { createApp } from '../server';
import { clearScopeCache } from '../services/scope-service';
import { initStorage } from '../services/storage-service';
import {
  authHeader,
  closeIntegrationClients,
  closeServer,
  listenApp,
  probeIntegrationInfrastructure,
  removeTestAccounts,
  requestJson,
} from '../test-utils/integration';
import { admin, importRows, regionId, resetRevenue, stageFile, workbook } from '../test-utils/revenue-fixtures';

import type { Job } from 'bullmq';
import type { AppServer, IntegrationGate } from '../test-utils/integration';
import type { ReportJobData } from '../types/report';

type Role = 'public' | 'viewer' | 'operator' | 'admin';

const PERIOD = '2026-01';
const REPORTS_BUCKET = process.env.STORAGE_REPORTS_BUCKET ?? 'reports';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
/** Amounts that appear nowhere else, to search answers for. */
const INSIDE = 1_111_000_001;
const OUTSIDE = 7_777_000_003;
const OUTSIDE_TARGET = 8_888_000_005;

/**
 * Every route of the API with the least role that may use it. `query` and `body`
 * are harmless: they read, or are refused only after the role was checked.
 */
interface RouteCase {
  route: string;
  least: Role;
  query?: string;
  body?: unknown;
  /** Uses up the session it is called with. */
  endsSession?: boolean;
}

const ROUTES: readonly RouteCase[] = [
  { route: 'GET /auth/options', least: 'public' },
  { route: 'POST /auth/login', least: 'public', body: {} },
  { route: 'POST /auth/second-factor', least: 'public', body: {} },
  { route: 'POST /auth/oidc/start', least: 'public' },
  { route: 'POST /auth/oidc/finish', least: 'public', body: {} },
  { route: 'POST /auth/refresh', least: 'public' },
  { route: 'POST /auth/logout', least: 'public' },
  { route: 'POST /auth/forgot-password', least: 'public', body: {} },
  { route: 'POST /auth/reset-password', least: 'public', body: {} },
  { route: 'POST /auth/invite', least: 'public', body: {} },
  { route: 'POST /auth/accept-invite', least: 'public', body: {} },
  { route: 'POST /auth/logout-all', least: 'viewer', endsSession: true },
  { route: 'POST /auth/change-password', least: 'viewer', body: {} },
  { route: 'GET /auth/sessions', least: 'viewer' },
  { route: 'DELETE /auth/sessions/:sessionId', least: 'viewer' },
  { route: 'GET /auth/two-factor', least: 'viewer' },
  { route: 'POST /auth/two-factor/setup', least: 'viewer', body: {} },
  { route: 'POST /auth/two-factor/enable', least: 'viewer', body: {} },
  { route: 'POST /auth/two-factor/disable', least: 'viewer', body: {} },
  { route: 'POST /auth/two-factor/recovery-codes', least: 'viewer', body: {} },
  { route: 'POST /auth/two-factor/recovery-codes/kept', least: 'viewer' },
  { route: 'GET /regions/', least: 'public' },
  { route: 'GET /regions/:id/summary', least: 'viewer', query: `from=${PERIOD}&to=${PERIOD}` },
  { route: 'GET /geo/choropleth', least: 'public', query: `period=${PERIOD}` },
  { route: 'GET /geo/periods', least: 'public' },
  { route: 'GET /uploads/template', least: 'operator' },
  { route: 'GET /uploads/', least: 'operator' },
  { route: 'POST /uploads/', least: 'operator' },
  { route: 'GET /uploads/:id', least: 'operator' },
  { route: 'GET /uploads/:id/rows', least: 'operator' },
  { route: 'PATCH /uploads/:id/rows/:rowId', least: 'operator', body: {} },
  { route: 'POST /uploads/:id/confirm', least: 'operator', body: {} },
  { route: 'POST /uploads/:id/cancel', least: 'operator' },
  { route: 'GET /region-aliases/', least: 'viewer' },
  { route: 'POST /region-aliases/', least: 'operator', body: {} },
  { route: 'PATCH /region-aliases/:aliasId', least: 'admin', body: {} },
  { route: 'DELETE /region-aliases/:aliasId', least: 'admin' },
  { route: 'POST /reports/export', least: 'viewer', body: {} },
  { route: 'GET /reports/', least: 'viewer' },
  { route: 'GET /reports/:id', least: 'viewer' },
  { route: 'GET /reports/:id/file', least: 'viewer' },
  { route: 'GET /rank', least: 'public', query: `period=${PERIOD}` },
  { route: 'GET /surplus-defisit', least: 'public', query: `periode=${PERIOD}` },
  { route: 'GET /rankfin/league', least: 'public', query: `periode=${PERIOD}` },
  { route: 'GET /defisitwatch/watchlist', least: 'public', query: `periode=${PERIOD}` },
  { route: 'GET /defisitwatch/daerah/:id/penjelasan', least: 'viewer', query: `periode=${PERIOD}` },
  { route: 'GET /alerts/', least: 'viewer' },
  { route: 'POST /alerts/read', least: 'viewer', body: {} },
  { route: 'GET /alerts/:id/assignees', least: 'operator' },
  { route: 'POST /alerts/:id/acknowledge', least: 'operator', body: {} },
  { route: 'POST /alerts/:id/reopen', least: 'operator', body: {} },
  { route: 'POST /alerts/:id/assign', least: 'operator', body: {} },
  { route: 'GET /notifications/', least: 'viewer' },
  { route: 'GET /notifications/summary', least: 'viewer' },
  { route: 'POST /notifications/read', least: 'viewer', body: {} },
  { route: 'GET /notifications/preferences', least: 'viewer' },
  { route: 'PUT /notifications/preferences/:kind', least: 'viewer', body: {} },
  { route: 'GET /report-schedules/', least: 'operator' },
  { route: 'POST /report-schedules/', least: 'operator', body: {} },
  { route: 'PUT /report-schedules/:id', least: 'operator', body: {} },
  { route: 'DELETE /report-schedules/:id', least: 'operator' },
  { route: 'POST /report-schedules/:id/run', least: 'operator' },
  { route: 'GET /audit-logs/', least: 'admin' },
  { route: 'GET /audit-logs/export', least: 'admin' },
  { route: 'GET /analytics/overview', least: 'viewer', query: `period=${PERIOD}&from=${PERIOD}&to=${PERIOD}` },
  { route: 'GET /analytics/rankings', least: 'viewer', query: `period=${PERIOD}&from=${PERIOD}&to=${PERIOD}` },
  { route: 'GET /analytics/reporting-matrix', least: 'viewer', query: `period=${PERIOD}&from=${PERIOD}&to=${PERIOD}` },
  { route: 'GET /analytics/reporting-matrix/:regionId/:period', least: 'viewer' },
  { route: 'PUT /analytics/reporting-matrix/:regionId/:period/note', least: 'operator', body: {} },
  { route: 'DELETE /analytics/reporting-matrix/:regionId/:period/note', least: 'operator' },
  { route: 'GET /analytics/targets', least: 'viewer', query: `period=${PERIOD}` },
  { route: 'POST /analytics/targets', least: 'operator', body: {} },
  { route: 'GET /approvals/', least: 'operator' },
  { route: 'GET /approvals/periods/locks', least: 'viewer' },
  { route: 'GET /approvals/uploads/:workflowId', least: 'viewer' },
  { route: 'POST /approvals/uploads/:uploadId/submit', least: 'operator', body: {} },
  { route: 'POST /approvals/uploads/:workflowId/review', least: 'operator', body: {} },
  { route: 'POST /approvals/uploads/:workflowId/approve', least: 'admin', body: {} },
  { route: 'POST /approvals/uploads/:workflowId/publish', least: 'admin', body: {} },
  { route: 'POST /approvals/periods/:period/lock', least: 'admin', body: {} },
  { route: 'POST /approvals/periods/:period/unlock', least: 'admin', body: {} },
  { route: 'GET /meta/freshness', least: 'public' },
  { route: 'GET /meta/health', least: 'viewer' },
  { route: 'GET /saved-views/', least: 'viewer' },
  { route: 'POST /saved-views/', least: 'viewer', body: {} },
  { route: 'GET /geo/boundaries', least: 'public' },
  { route: 'GET /analytics/forecast', least: 'viewer', query: `period=${PERIOD}` },
  { route: 'GET /print/report', least: 'public' },
  { route: 'GET /report-templates/preview-data', least: 'operator', query: `period=${PERIOD}` },
  { route: 'GET /failed-work/', least: 'admin' },
  { route: 'POST /failed-work/retry', least: 'admin' },
  { route: 'POST /failed-work/:kind/:id/retry', least: 'admin' },
  { route: 'DELETE /failed-work/:kind/:id', least: 'admin' },
  { route: 'POST /reports/:id/repeat', least: 'viewer' },
  { route: 'PATCH /saved-views/:id', least: 'viewer', body: {} },
  { route: 'DELETE /saved-views/:id', least: 'viewer' },
  { route: 'GET /report-templates/', least: 'operator' },
  { route: 'GET /report-templates/:id', least: 'operator' },
  { route: 'POST /report-templates/', least: 'admin', body: {} },
  { route: 'PUT /report-templates/:id', least: 'admin', body: {} },
  { route: 'DELETE /report-templates/:id', least: 'admin' },
  { route: 'GET /me/', least: 'viewer' },
  { route: 'PATCH /me/', least: 'viewer', body: {} },
  { route: 'GET /users/', least: 'admin' },
  { route: 'GET /users/invites', least: 'admin' },
  { route: 'POST /users/invites', least: 'admin', body: {} },
  { route: 'POST /users/invites/:id/renew', least: 'admin' },
  { route: 'DELETE /users/invites/:id', least: 'admin' },
  { route: 'PATCH /users/:id', least: 'admin', body: {} },
  { route: 'PUT /users/:id/regions', least: 'admin', body: {} },
  { route: 'POST /users/:id/reset-password', least: 'admin' },
  { route: 'POST /users/:id/reset-two-factor', least: 'admin' },
  { route: 'POST /users/:id/end-sessions', least: 'admin' },
  { route: 'GET /fiscal-rules/', least: 'viewer' },
  { route: 'POST /fiscal-rules/preview', least: 'admin', body: {} },
  { route: 'POST /fiscal-rules/', least: 'admin', body: {} },
  { route: 'POST /fiscal-rules/:id/end', least: 'admin', body: {} },
  { route: 'GET /revenue-types/', least: 'public' },
  { route: 'GET /api-keys/', least: 'admin' },
  { route: 'POST /api-keys/', least: 'admin', body: {} },
  { route: 'DELETE /api-keys/:id', least: 'admin' },
  { route: 'GET /webhooks/', least: 'admin' },
  { route: 'POST /webhooks/', least: 'admin', body: {} },
  { route: 'DELETE /webhooks/:id', least: 'admin' },
  { route: 'POST /webhooks/:id/ping', least: 'admin' },
];

const RANK: Record<Role, number> = { public: 0, viewer: 1, operator: 2, admin: 3 };

interface RouterLayer {
  route?: { path: string; stack: Array<{ method?: string }> };
}

/** What Express really serves. */
function servedRoutes(): string[] {
  return API_ROUTERS.flatMap(([prefix, router]) =>
    (router.stack as unknown as RouterLayer[]).flatMap(({ route }) => {
      if (!route) return [];
      const methods = new Set(route.stack.map((handler) => handler.method?.toUpperCase()).filter(Boolean));
      return [...methods].map((method) => `${method} ${`${prefix}${route.path}`.replace('//', '/')}`);
    }));
}

describe('access control', { timeout: 60_000 }, () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let kudus: string;
  let surabaya: string;
  let jateng: string;
  let jatim: string;
  const uploads = { inside: '', outside: '' };

  const headerOf = async (role: Role) => (role === 'public' ? undefined : authHeader(role));

  /** Someone who may only work on Kabupaten Kudus. */
  async function scopedHeader(role: 'viewer' | 'operator'): Promise<{ header: string; sub: string }> {
    const header = await authHeader(role);
    const me = await requestJson<{ data: { sub: string } }>(app.baseUrl, '/api/me', { headers: { Authorization: header } });
    await limitTo(me.body.data.sub, [kudus]);
    return { header, sub: me.body.data.sub };
  }

  async function limitTo(sub: string, regionIds: string[]) {
    await getPgPool().query('DELETE FROM user_region_scopes WHERE user_sub = $1', [sub]);
    await getPgPool().query("INSERT INTO user_region_scopes (user_sub, region_id, created_by) SELECT $1, id, 'it' FROM unnest($2::uuid[]) AS id", [sub, regionIds]);
    clearScopeCache();
  }

  const call = (method: string, path: string, header: string | undefined, body?: unknown) =>
    requestJson<{ error?: string; details?: unknown }>(app.baseUrl, `/api${path}`, {
      method,
      headers: { ...(header ? { Authorization: header } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const fill = (path: string, region: string, other = UNKNOWN) =>
    path.replace(':regionId', region).replace('/regions/:id', `/regions/${region}`).replace('/daerah/:id', `/daerah/${region}`)
      .replace(':period', PERIOD).replace(/:\w+/g, other);

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    await initStorage();
    app = await listenApp(await createApp());
    [kudus, surabaya, jateng, jatim] = await Promise.all(['3319', '3578', '33', '35'].map(regionId));

    await resetRevenue();
    const header = ['Kode BPS', 'Wilayah', 'Periode', 'Nominal', 'Target'];
    await importRows([header, ['3319', 'Kabupaten Kudus', PERIOD, INSIDE, INSIDE]], admin);
    await importRows([header, ['3578', 'Kota Surabaya', PERIOD, OUTSIDE, OUTSIDE_TARGET]], admin);
    uploads.inside = await stageFile(await workbook([header, ['3319', 'Kabupaten Kudus', '2026-02', INSIDE, '']]), admin);
    uploads.outside = await stageFile(await workbook([header, ['3578', 'Kota Surabaya', '2026-02', OUTSIDE, '']]), admin);
    const pool = getPgPool();
    for (const region of [kudus, surabaya]) {
      await pool.query("INSERT INTO reporting_matrix_notes (region_id, period, note, created_by, updated_by) VALUES ($1, $2, 'catatan uji', 'it-admin', 'it-admin') ON CONFLICT DO NOTHING", [region, `${PERIOD}-01`]);
      await pool.query("INSERT INTO fiscal_alert_events (region_id, period, category, irf, reasons) VALUES ($1, $2, 'red', 80, '[]') ON CONFLICT DO NOTHING", [region, `${PERIOD}-01`]);
    }
    await pool.query(
      `INSERT INTO region_aliases (alias, normalized_alias, region_id, level, parent_id, created_by, updated_by)
       VALUES ('Pemkot Sby Uji', 'pemkotsbyuji', $1, 2, $2, 'it-admin', 'it-admin') ON CONFLICT DO NOTHING`, [surabaya, jatim]);
  });

  beforeEach(({ skip }) => {
    if (!gate.available) skip(gate.reason);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) {
      await getPgPool().query("DELETE FROM reporting_matrix_notes WHERE updated_by = 'it-admin'");
      await getPgPool().query("DELETE FROM region_aliases WHERE created_by = 'it-admin'");
      await getPgPool().query("DELETE FROM user_region_scopes WHERE created_by = 'it'");
      await resetRevenue();
      await removeTestAccounts();
    }
    await closeIntegrationClients();
  });

  it('answers in JSON and in Indonesian, also where there is nothing or the input is wrong', async () => {
    const header = await authHeader('viewer');
    expect(await call('GET', '/tidak-ada', header)).toMatchObject({ status: 404, body: { error: 'Alamat API tidak ditemukan' } });
    const { body } = await call('POST', '/reports/export', header, { period: 7, format: 'pdf' });
    expect(JSON.stringify(body)).toMatch(/Input tidak valid/);
    expect(JSON.stringify(body)).not.toMatch(/Invalid|expected/);
  });

  it('is decided here for every route there is', () => {
    expect(ROUTES.map(({ route }) => route).sort()).toEqual(servedRoutes().sort());
  });

  it.each(['public', 'viewer', 'operator', 'admin'] as const)('lets %s use exactly the routes of that role', async (role) => {
    const wrong: string[] = [];
    let header = await headerOf(role);
    for (const { route, least, query, body, endsSession } of ROUTES) {
      const [method, path] = route.split(' ');
      const { status } = await call(method, `${fill(path, kudus)}${query ? `?${query}` : ''}`, header, body);
      const expected = RANK[role] >= RANK[least] ? 'allowed' : role === 'public' ? 401 : 403;
      const actual = status === 401 || status === 403 ? status : 'allowed';
      if (actual !== expected || status >= 500 && status !== 503) wrong.push(`${route}: ${status}, expected ${expected}`);
      if (endsSession) header = await headerOf(role);
    }
    expect(wrong).toEqual([]);
  });

  it('never shows someone with regions anything about another one', async () => {
    const people = { viewer: await scopedHeader('viewer'), operator: await scopedHeader('operator') };
    const unrestricted = await authHeader('admin');
    const secrets = [surabaya, 'Surabaya', 'Pemkot Sby', String(OUTSIDE), String(OUTSIDE_TARGET), String(INSIDE + OUTSIDE), uploads.outside];
    const leaks: string[] = [];
    let proven = 0;
    for (const { route, least, query } of ROUTES) {
      const [method, path] = route.split(' ');
      // Where a region lies is public knowledge and the same for everyone.
      if (method !== 'GET' || least === 'admin' || path === '/geo/boundaries') continue;
      const url = `${fill(path, kudus, uploads.inside)}${query ? `?${query}` : ''}`;
      // An administrator first, so that a cache shared by mistake would show.
      const everything = JSON.stringify((await call(method, url, unrestricted)).body ?? '');
      if (secrets.some((secret) => everything.includes(secret))) proven += 1;
      for (const [role, { header }] of Object.entries(people)) {
        if (RANK[role as Role] < RANK[least]) continue;
        const answer = await call(method, url, header);
        const found = secrets.filter((secret) => JSON.stringify(answer.body ?? '').includes(secret));
        if (found.length > 0 || answer.status >= 400 && answer.status !== 404) leaks.push(`${role} ${url}: ${answer.status} ${found.join(', ')}`);
      }
    }
    expect(leaks).toEqual([]);
    // The search would have found something: these routes do show it to people without limits.
    expect(proven).toBeGreaterThanOrEqual(12);
  });

  it('answers the same for a region outside the scope and for one that does not exist', async () => {
    const { header } = await scopedHeader('operator');
    const report = { period: PERIOD, format: 'excel' };
    const requests: Array<[string, (region: string, province: string) => [string, string, unknown?]]> = [
      ['region summary', (region) => ['GET', `/regions/${region}/summary`]],
      ['province summary', (_region, province) => ['GET', `/regions/${province}/summary`]],
      ['choropleth', (_region, province) => ['GET', `/geo/choropleth?period=${PERIOD}&parent=${province}`]],
      ['watchlist detail', (region) => ['GET', `/defisitwatch/daerah/${region}/penjelasan?periode=${PERIOD}`]],
      ['overview', (_region, province) => ['GET', `/analytics/overview?period=${PERIOD}&provinceIds=${province}`]],
      ['rankings', (_region, province) => ['GET', `/analytics/rankings?period=${PERIOD}&provinceIds=${province}`]],
      ['matrix', (_region, province) => ['GET', `/analytics/reporting-matrix?period=${PERIOD}&provinceIds=${province}`]],
      ['matrix cell', (region) => ['GET', `/analytics/reporting-matrix/${region}/${PERIOD}`]],
      ['matrix cell in capitals', (region) => ['GET', `/analytics/reporting-matrix/${region.toUpperCase()}/${PERIOD}`]],
      ['write a note', (region) => ['PUT', `/analytics/reporting-matrix/${region}/${PERIOD}/note`, { note: 'diubah' }]],
      ['delete a note', (region) => ['DELETE', `/analytics/reporting-matrix/${region}/${PERIOD}/note`]],
      ['targets of a region', (region) => ['GET', `/analytics/targets?period=${PERIOD}&regionId=${region}`]],
      ['targets of a province', (_region, province) => ['GET', `/analytics/targets?period=${PERIOD}&provinceIds=${province}`]],
      ['set a target', (region) => ['POST', '/analytics/targets', { regionId: region, period: PERIOD, target: 5 }]],
      ['aliases', (region) => ['GET', `/region-aliases?regionId=${region}`]],
      ['report on a region', (region) => ['POST', '/reports/export', { ...report, regionIds: [region] }]],
      ['report on a province', (_region, province) => ['POST', '/reports/export', { ...report, regionIds: [province], provinceIds: [province] }]],
    ];
    for (const [name, build] of requests) {
      const [method, path, body] = build(surabaya, jatim);
      const outside = await call(method, path, header, body);
      expect(outside, name).toMatchObject({ status: 403, body: { details: { code: 'REGION_SCOPE' } } });
      const [, unknownPath, unknownBody] = build(UNKNOWN, UNKNOWN);
      const unknown = await call(method, unknownPath, header, unknownBody);
      expect({ status: unknown.status, body: unknown.body }, name).toEqual({ status: outside.status, body: outside.body });
      // The own region and its province stay available.
      const [, ownPath, ownBody] = build(kudus, jateng);
      if (method === 'GET') expect((await call(method, ownPath, header, ownBody)).status, name).toBe(200);
    }
    const { rows } = await getPgPool().query('SELECT note FROM reporting_matrix_notes WHERE region_id = $1', [surabaya]);
    expect(rows).toEqual([{ note: 'catatan uji' }]);
    // Uploads of others are not there at all.
    for (const path of [`/uploads/${uploads.outside}`, `/uploads/${uploads.outside}/rows`, `/approvals/uploads/${uploads.outside}`]) {
      expect((await call('GET', path, header)).status, path).toBe(404);
    }
  });

  it('leaves the rows of others out of an uploaded file, and says nothing about them', async () => {
    const { header, sub } = await scopedHeader('operator');
    const file = await workbook([
      ['Kode BPS', 'Wilayah', 'Periode', 'Nominal', 'Target'],
      // The stored amounts, guessed right, guessed wrong, and not given.
      ['3319', 'Kabupaten Kudus', PERIOD, INSIDE + 1, ''], ['3578', 'Kota Surabaya', PERIOD, OUTSIDE, OUTSIDE_TARGET],
      ['3578', 'Kota Surabaya', PERIOD, 1_000_001, 1_000_001], ['3578', 'Kota Surabaya', PERIOD, '', ''],
    ]);
    const uploadId = await stageFile(file, { id: sub, role: 'operator' });
    type Row = { id: string; regionName: string; revision: number; excluded: boolean; unchanged: boolean; shareAmount: number | null; findings: Array<{ code: string; message: string }> };
    const rows = async () => ((await call('GET', `/uploads/${uploadId}/rows`, header)).body as unknown as { data: Row[] }).data;
    const [own, ...others] = await rows();
    expect(own).toMatchObject({ regionName: 'Kabupaten Kudus', excluded: false });
    expect(own.findings.map((finding) => finding.code).sort()).toEqual(['duplicate_overwrite', 'outside_scope']);
    expect(own.findings.find((finding) => finding.code === 'outside_scope')!.message).toBe('3 baris tentang wilayah yang tidak boleh Anda unggah diabaikan: Kota Surabaya');
    for (const row of others) expect(row).toMatchObject({ excluded: true, unchanged: false, shareAmount: null, findings: [] });

    // Neither the operator nor an administrator's edit brings anything out.
    const path = `/uploads/${uploadId}/rows/${others[1].id}`;
    expect((await call('PATCH', path, header, { excluded: false })).status).toBe(403);
    expect((await call('PATCH', path, header, { grossAmount: 5 })).status).toBe(403);
    expect((await call('PATCH', path, await authHeader('admin'), { excluded: false })).status).toBe(200);
    const again = JSON.stringify((await rows()).slice(1));
    expect(again).toContain('di luar wilayah yang boleh Anda unggah');
    expect(again).not.toMatch(/existingGross|sudah ada|akan diganti|sudah tersimpan/);
    // Leaving a row out is always possible.
    expect(await call('PATCH', path, header, { excluded: true })).toMatchObject({ status: 200, body: { data: { excluded: true } } });

    await expect(stageFile(await workbook([['Kode BPS', 'Wilayah', 'Periode', 'Nominal'], ['3578', 'Kota Surabaya', PERIOD, 1]]), { id: sub, role: 'operator' }).then(async (id) =>
      (await getPgPool().query<{ message: string }>("SELECT errors->0->>'message' AS message FROM uploads WHERE id = $1", [id])).rows[0].message)).resolves.toMatch(/hanya memuat wilayah yang tidak boleh/);
  });

  it('keeps the work of others out of small answers too', async () => {
    const { header } = await scopedHeader('operator');
    // Uploads of others are not there, whatever is asked of them.
    for (const step of ['submit', 'review']) {
      const answer = await call('POST', `/approvals/uploads/${uploads.outside}/${step}`, header, {});
      expect(answer, step).toMatchObject({ status: 404 });
      expect(JSON.stringify(answer.body)).not.toMatch(/Surabaya/);
    }
    // When the figures last changed: of the own regions only.
    const freshness = async (who: string) => (await call('GET', '/meta/freshness', who)).body as unknown as { data: { dataAsOf: string; lastUploadId: string | null } };
    const before = await freshness(header);
    await getPgPool().query('UPDATE payments SET updated_at = NOW() WHERE region_id = $1', [surabaya]);
    expect(await freshness(header)).toEqual(before);
    expect(before.data.lastUploadId).toBeNull();
    expect((await freshness(await authHeader('admin'))).data.dataAsOf > before.data.dataAsOf).toBe(true);
    // Writing about a province takes all of it.
    expect((await call('PUT', `/analytics/reporting-matrix/${jateng}/${PERIOD}/note`, header, { note: 'x' })).status).toBe(403);
    expect((await call('DELETE', `/analytics/reporting-matrix/${jateng}/${PERIOD}/note`, header)).status).toBe(403);
    expect((await call('PUT', `/analytics/reporting-matrix/${kudus}/${PERIOD}/note`, header, { note: 'catatan sendiri' })).status).toBe(200);
    expect((await call('PUT', `/analytics/reporting-matrix/${jateng}/${PERIOD}/note`, await authHeader('admin'), { note: 'x' })).status).toBe(404);
    // Agreements with other regions.
    await getPgPool().query("INSERT INTO fiscal_rules(region_id, rate, effective_from, version, reason, created_by) VALUES ($1, 0.2, '2031-01-01', 99, 'Perjanjian khusus uji', 'it'), ($2, 0.2, '2031-01-01', 99, 'Perjanjian provinsi uji', 'it')", [surabaya, jateng]);
    const reasons = async (who: string) => JSON.stringify((await call('GET', '/fiscal-rules', who)).body);
    expect(await reasons(header)).toContain('Perjanjian provinsi uji');
    expect(await reasons(header)).not.toContain('Perjanjian khusus uji');
    expect(await reasons(await authHeader('admin'))).toContain('Perjanjian khusus uji');
  });

  it('answers a malformed id like any other mistake in the request', async () => {
    const header = await authHeader('admin');
    for (const path of ['/regions?parent=abc', '/uploads/abc', '/uploads/abc/rows', '/reports/abc', '/region-aliases?regionId=abc', '/regions/abc/summary', '/approvals/uploads/abc', '/defisitwatch/daerah/abc/penjelasan']) {
      expect([400, 404], path).toContain((await call('GET', path, header)).status);
    }
    expect((await call('GET', `/defisitwatch/daerah/${jateng}/penjelasan?periode=${PERIOD}`, header)).status).toBe(404);
  });

  it('counts only the own regions in totals, whoever asked first', async () => {
    const [everyone, limited] = [await authHeader('viewer'), await scopedHeader('viewer')];
    const total = async (header: string, path: string, pick: (body: never) => number | null) => pick((await call('GET', path, header)).body as never);
    type Choropleth = { metadata: { totals: { gross: number } } };
    type Overview = { data: { kpis: { grossTotal: number } } };
    const surfaces: Array<[string, (body: never) => number | null]> = [
      [`/geo/choropleth?period=${PERIOD}`, (body: Choropleth) => body.metadata.totals.gross],
      [`/geo/choropleth?period=${PERIOD}&level=1`, (body: Choropleth) => body.metadata.totals.gross],
      [`/analytics/overview?period=${PERIOD}&from=${PERIOD}&to=${PERIOD}`, (body: Overview) => body.data.kpis.grossTotal],
    ] as never;
    for (const [path, pick] of surfaces) {
      await invalidateCaches();
      for (const round of [1, 2]) {
        expect(await total(everyone, path, pick), `${path} round ${round}`).toBe(INSIDE + OUTSIDE);
        expect(await total(limited.header, path, pick), `${path} round ${round}`).toBe(INSIDE);
      }
    }
    await limitTo(limited.sub, [surabaya]);
    expect(await total(limited.header, surfaces[0][0], surfaces[0][1])).toBe(OUTSIDE);
  });

  describe('in reports', () => {
    async function makeReport(header: string, regionIds: string[]): Promise<string> {
      const created = await requestJson<{ data: { jobId: string } }>(app.baseUrl, '/api/reports/export', {
        method: 'POST', headers: { Authorization: header, 'Content-Type': 'application/json' }, body: JSON.stringify({ period: PERIOD, format: 'excel', regionIds }),
      });
      expect(created.status).toBe(201);
      return created.body.data.jobId;
    }
    const generate = async (jobId: string) => {
      await generateReport({ id: jobId, data: { jobId } } as unknown as Job<ReportJobData>);
    };
    const reportOf = (header: string, jobId: string) =>
      requestJson<{ data: { status: string; errorMessage?: string; summary?: { gross: number } } }>(app.baseUrl, `/api/reports/${jobId}`, { headers: { Authorization: header } });

    async function textOf(jobId: string): Promise<string> {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      const file = await getS3Client().send(new GetObjectCommand({ Bucket: REPORTS_BUCKET, Key: `${jobId}.xlsx` }));
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.from(await file.Body!.transformToByteArray()) as never);
      return JSON.stringify(book.worksheets.map((sheet) => sheet.getSheetValues()));
    }

    it('writes only the regions the requester may see, and says so', async () => {
      const { header } = await scopedHeader('viewer');
      // The whole province was asked for; only one part of it may be seen.
      const jobId = await makeReport(header, [jateng]);
      await generate(jobId);
      expect((await reportOf(header, jobId)).body.data).toMatchObject({ status: 'completed', summary: { gross: INSIDE } });
      const content = await textOf(jobId);
      expect(content).toContain('Kudus');
      expect(content).toContain('Hanya wilayah dalam cakupan');
      for (const secret of ['Surabaya', String(OUTSIDE), String(OUTSIDE_TARGET)]) expect(content).not.toContain(secret);
    });

    it('judges the scope when the work is done, and hides older reports when it shrinks', async () => {
      const { header, sub } = await scopedHeader('viewer');
      await limitTo(sub, [kudus, surabaya]);
      const [finished, waiting] = [await makeReport(header, [jateng, jatim]), await makeReport(header, [surabaya])];
      await generate(finished);
      expect((await reportOf(header, finished)).body.data.summary).toMatchObject({ gross: INSIDE + OUTSIDE });

      await limitTo(sub, [kudus]);
      expect((await reportOf(header, finished)).status).toBe(404);
      const list = await requestJson<{ data: Array<{ jobId: string }> }>(app.baseUrl, '/api/reports', { headers: { Authorization: header } });
      expect(list.body.data.map((job) => job.jobId)).toEqual([waiting]);
      await generate(waiting);
      expect((await reportOf(header, waiting)).body.data).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('di luar cakupan') });

      // Without a limit again, both come back.
      await limitTo(sub, []);
      expect((await reportOf(header, finished)).status).toBe(200);

      // What a report is about decides, not what its maker could see besides.
      const [own] = [await makeReport(header, [kudus])];
      await generate(own);
      await limitTo(sub, [kudus]);
      expect((await reportOf(header, own)).status).toBe(200);
    });

    it('belong to whoever asked for them', async () => {
      const { header } = await scopedHeader('viewer');
      const jobId = await makeReport(header, [kudus]);
      expect((await reportOf(await authHeader('operator'), jobId)).status).toBe(404);
      expect((await reportOf(await authHeader('admin'), jobId)).status).toBe(200);
      expect((await reportOf(header, randomUUID())).status).toBe(404);
    });
  });
});
