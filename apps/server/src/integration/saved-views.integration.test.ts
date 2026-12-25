import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { createApp } from '../server';
import { clearScopeCache } from '../services/scope-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';

import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { SavedView } from '../types/saved-view';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';

describe('saved views', () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  const api = <T = { data: SavedView; error: string }>(who: TestAccount, method: string, path = '', body?: unknown) =>
    requestJson<T>(app.baseUrl, `/api/saved-views${path}`, { method, headers: { Authorization: who.header, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const names = async (who: TestAccount, query = '') => (await api<{ data: SavedView[] }>(who, 'GET', query)).body.data.map((view) => view.name);
  const regionId = async (code: string) => (await getPgPool().query<{ id: string }>('SELECT id::text FROM regions WHERE code_bps = $1', [code])).rows[0].id;

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    app = await listenApp(await createApp());
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    clearScopeCache();
    await removeTestAccounts();
    await getPgPool().query('DELETE FROM saved_views');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    await closeIntegrationClients();
  });

  it('are private until their owner shares them, and again when the owner stops', async () => {
    const [ani, budi] = [await testAccount('viewer'), await testAccount('viewer')];
    const { status, body } = await api(ani, 'POST', '', { page: 'analytics', name: '  Pertumbuhan ', params: { from: '2025-01', to: '', rank: 'growth' } });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ name: 'Pertumbuhan', params: { from: '2025-01', to: '', rank: 'growth' }, visibility: 'private', editable: true, owner: { id: ani.id } });
    expect(await names(budi)).toEqual([]);
    // Someone who cannot see it learns nothing, not even that it exists.
    expect((await api(budi, 'PATCH', `/${body.data.id}`, { name: 'x' })).status).toBe(404);
    expect((await api(budi, 'DELETE', `/${body.data.id}`)).status).toBe(404);

    expect((await api(ani, 'PATCH', `/${body.data.id}`, { visibility: 'team' })).body.data).toMatchObject({ visibility: 'team', name: 'Pertumbuhan', params: { rank: 'growth' } });
    const [shared] = (await api<{ data: SavedView[] }>(budi, 'GET')).body.data;
    expect(shared).toMatchObject({ name: 'Pertumbuhan', editable: false, owner: { id: ani.id, name: expect.any(String) } });
    expect(await api(budi, 'PATCH', `/${shared.id}`, { name: 'x' })).toMatchObject({ status: 403, body: { error: expect.stringContaining('Hanya pemilik atau admin') } });
    expect((await api(budi, 'DELETE', `/${shared.id}`)).status).toBe(403);
    expect(await names(budi, '?page=map')).toEqual([]);

    await api(ani, 'PATCH', `/${shared.id}`, { visibility: 'private' });
    expect(await names(budi)).toEqual([]);
  });

  it('can be renamed and given new filters, with one name per page and owner', async () => {
    const ani = await testAccount('viewer');
    const first = (await api(ani, 'POST', '', { page: 'map', name: 'Satu', params: { period: '2025-06' } })).body.data;
    await api(ani, 'POST', '', { page: 'map', name: 'Dua', params: {} });
    expect((await api(ani, 'POST', '', { page: 'map', name: 'Satu', params: {} })).status).toBe(409);
    expect((await api(ani, 'PATCH', `/${first.id}`, { name: 'Dua' })).status).toBe(409);
    expect((await api(ani, 'POST', '', { page: 'analytics', name: 'Satu', params: {} })).status).toBe(201);

    const changed = (await api(ani, 'PATCH', `/${first.id}`, { name: 'Tiga', params: { period: '2025-07', jenis: 'pkb' } })).body.data;
    expect(changed).toMatchObject({ name: 'Tiga', params: { period: '2025-07', jenis: 'pkb' } });
    // Filters of the other page, and nothing at all.
    expect((await api(ani, 'PATCH', `/${first.id}`, { params: { rank: 'growth' } })).status).toBe(400);
    expect((await api(ani, 'PATCH', `/${first.id}`, {})).body.error).toBe('Tidak ada yang diubah');
    expect((await api(ani, 'DELETE', `/${first.id}`)).status).toBe(204);
    expect((await api(ani, 'DELETE', `/${first.id}`)).status).toBe(404);
    expect((await api(ani, 'DELETE', `/${UNKNOWN}`)).status).toBe(404);
    expect(await names(ani)).toEqual(['Dua', 'Satu']);
  });

  it('are changed by administrators once shared, and stay with their owner', async () => {
    const [ani, admin] = [await testAccount('operator'), await testAccount('admin')];
    const view = (await api(ani, 'POST', '', { page: 'map', name: 'Bersama', params: {}, visibility: 'team' })).body.data;
    const mine = (await api(ani, 'POST', '', { page: 'map', name: 'Pribadi', params: {} })).body.data;
    expect(await names(admin)).toEqual(['Bersama']);
    expect((await api(admin, 'PATCH', `/${view.id}`, { name: 'Milik bersama' })).body.data).toMatchObject({ editable: true, owner: { id: ani.id } });
    expect((await api(admin, 'DELETE', `/${mine.id}`)).status).toBe(404);
    expect((await api(admin, 'DELETE', `/${view.id}`)).status).toBe(204);
    expect(await names(ani)).toEqual(['Pribadi']);
  });

  it('are hidden from people whose regions do not cover the ones they name', async () => {
    const [jateng, surabaya] = await Promise.all(['33', '3578'].map(regionId));
    const admin = await testAccount('admin');
    const [ofKudus, ofJateng] = [await testAccount('operator', 'Kudus', ['3319']), await testAccount('viewer', 'Jateng', ['33'])];
    const share = (page: string, name: string, params: object) => api(admin, 'POST', '', { page, name, params, visibility: 'team' });
    await share('map', 'a tanpa wilayah', { period: '2025-06' });
    await share('map', 'b Kudus', { region: 'Kabupaten Kudus' });
    await share('map', 'c Surabaya', { region: 'Kota Surabaya' });
    await share('map', 'd nama lama', { region: 'Kabupaten Entah' });
    await share('map', 'd2 Jateng dibuka', { parent: jateng, view: 'tabel', cmp: 'mom' });
    await share('analytics', 'e tanpa provinsi', { prov: '' });
    await share('analytics', 'f Jateng', { prov: jateng });
    await share('analytics', 'g Jateng dan Surabaya', { prov: `${jateng},${surabaya}` });

    expect(await names(ofKudus)).toEqual(['a tanpa wilayah', 'b Kudus', 'e tanpa provinsi']);
    expect(await names(ofJateng)).toEqual(['a tanpa wilayah', 'b Kudus', 'd2 Jateng dibuka', 'e tanpa provinsi', 'f Jateng']);
    expect(await names(admin)).toHaveLength(8);
    const hidden = (await api<{ data: SavedView[] }>(admin, 'GET')).body.data.find((view) => view.name === 'c Surabaya')!;
    expect((await api(ofKudus, 'DELETE', `/${hidden.id}`)).status).toBe(404);
  });
});
