import { createServer, get, type IncomingHttpHeaders, type Server } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { getPgPool } from '../db/postgres';
import { connectedRedisClient, invalidateCaches } from '../db/redis';
import { createApp } from '../server';
import { warnAboutExpiringKeys } from '../services/api-key-service';
import { approveWorkflow, publishWorkflow, reviewWorkflow, submitUpload } from '../services/approval-service';
import { refreshRevenue } from '../services/revenue-read-model';
import { resealWebhookSecrets, sendDueWebhooks, signWebhook } from '../services/webhook-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';
import { admin as importer, importRows, regionId, resetRevenue } from '../test-utils/revenue-fixtures';
import { integrationPeriod, integrationRegion, integrationRevenue, integrationRevenueType, integrationTargets } from '../types/integration';

import type { AddressInfo } from 'node:net';
import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { FailedWork } from '../types/failed-work';
import type { ApiKey } from '../types/integration';
import type { Webhook } from '../types/webhook';

const HEADER = ['Kode BPS', 'Wilayah', 'Periode', 'Jenis', 'Nominal', 'Target'];
const KEY = { name: 'SIPD', permissions: ['revenue:read', 'targets:read'], regionIds: [] as string[], expiresInDays: 90 };

async function publish(rows: unknown[][]): Promise<string> {
  const { id } = await submitUpload(await importRows([HEADER, ...rows], importer), importer);
  await reviewWorkflow(id, importer);
  // Whoever brings a file in does not approve it.
  await approveWorkflow(id, { ...importer, id: `${importer.id}-lain` });
  await publishWorkflow(id, importer);
  return id;
}

describe('the integration API', { timeout: 60_000 }, () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let admin: TestAccount;
  const pool = () => getPgPool();
  const asAdmin = <T = unknown>(method: string, path: string, body?: unknown) =>
    requestJson<T>(app.baseUrl, `/api${path}`, { method, headers: { Authorization: admin.header, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const makeKey = async (input: Partial<typeof KEY> & { requestsPerMinute?: number } = {}) => (await asAdmin<{ data: { apiKey: ApiKey; key: string } }>('POST', '/api-keys', { ...KEY, ...input })).body.data;
  const read = <T = unknown>(key: string | null, path: string, headers: Record<string, string> = {}) =>
    requestJson<{ data: T; error: string }>(app.baseUrl, `/api/integration/v1${path}`, { headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers } });
  /** The answer, after comparing it with the published schema. */
  const readAs = async <Schema extends z.ZodType>(schema: Schema, key: string, path: string): Promise<z.infer<Schema>> => {
    const { status, body } = await read(key, path);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(Object.keys(body)).toEqual(['data']);
    return schema.parse(body.data);
  };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('WEBHOOK_PRIVATE_HOSTS', '127.0.0.1');
    app = await listenApp(await createApp());
  });
  const cleanUp = async () => {
    await (await connectedRedisClient()).del('petakeu:rate:unknown-api-key:127.0.0.1');
    await pool().query('DELETE FROM api_keys');
    await pool().query('DELETE FROM webhooks');
    await removeTestAccounts();
    await resetRevenue();
    await invalidateCaches();
  };
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await cleanUp();
    admin = await testAccount('admin', 'Ani Admin');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) await cleanUp();
    await closeIntegrationClients();
  });

  describe('a key', () => {
    it('is shown once, kept as a hash, and told apart by its end', async () => {
      const { key, apiKey } = await makeKey();
      expect(key).toMatch(/^petakeu_[\w-]{43}$/);
      expect(apiKey).toMatchObject({ name: 'SIPD', hint: key.slice(-4), status: 'active', createdBy: 'Ani Admin', lastUsedAt: null, requestsPerMinute: 120, regions: [] });
      const { rows } = await pool().query('SELECT to_jsonb(k)::text AS row FROM api_keys k UNION ALL SELECT to_jsonb(a)::text FROM audit_logs a WHERE a.resource = $1', ['api_keys']);
      expect(rows.length).toBeGreaterThan(1);
      expect(JSON.stringify(rows)).not.toContain(key.slice(8));
      await read(key, '/regions');
      await vi.waitFor(async () => expect((await asAdmin<{ data: ApiKey[] }>('GET', '/api-keys')).body.data[0].lastUsedAt).not.toBeNull());
    });

    it('opens nothing else, and nothing else opens the integration API', async () => {
      const { key } = await makeKey();
      for (const path of ['/users', '/me', '/analytics/overview?from=2026-01&to=2026-01', '/geo/choropleth?period=2026-01', '/api-keys']) {
        expect((await requestJson(app.baseUrl, `/api${path}`, { headers: { Authorization: `Bearer ${key}` } })).status, path).toBe(401);
      }
      for (const wrong of [null, `${key}x`, key.toUpperCase(), admin.header.slice(7)]) {
        const answer = await read(wrong, '/regions');
        expect(answer.status, String(wrong)).toBe(401);
        expect(answer.response.headers.get('www-authenticate')).toBe('Bearer');
      }
      expect((await requestJson(app.baseUrl, '/api/integration/v1/regions', { method: 'POST', headers: { Authorization: `Bearer ${key}` } })).status).toBe(404);
    });

    it('stops at once when it is revoked or has ended', async () => {
      const [revoked, ended] = [await makeKey(), await makeKey({ name: 'Lama' })];
      expect((await asAdmin('DELETE', `/api-keys/${revoked.apiKey.id}`)).status).toBe(204);
      expect((await asAdmin('DELETE', `/api-keys/${revoked.apiKey.id}`)).status).toBe(404);
      await pool().query("UPDATE api_keys SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1", [ended.apiKey.id]);
      for (const { key } of [revoked, ended]) expect((await read(key, '/regions')).status).toBe(401);
      const { body } = await asAdmin<{ data: ApiKey[] }>('GET', '/api-keys');
      expect(Object.fromEntries(body.data.map((key) => [key.name, key.status]))).toEqual({ SIPD: 'revoked', Lama: 'expired' });
    });

    it('must have an end, and only permissions and regions that exist', async () => {
      for (const wrong of [{ expiresInDays: 0 }, { expiresInDays: 4000 }, { expiresInDays: undefined }, { permissions: ['revenue:write'] }, { regionIds: ['00000000-0000-4000-8000-000000000000'] }, { name: ' ' }, { requestsPerMinute: 100_000 }, { admin: true }]) {
        expect((await asAdmin('POST', '/api-keys', { ...KEY, ...wrong })).status, JSON.stringify(wrong)).toBe(400);
      }
    });

    it('has a number of requests per minute of its own', async () => {
      vi.stubEnv('RATE_LIMIT_FACTOR', '1');
      const [slow, other] = [await makeKey({ requestsPerMinute: 10 }), await makeKey()];
      const statuses = [];
      for (let i = 0; i < 12; i += 1) statuses.push((await read(slow.key, '/revenue-types')).status);
      expect(statuses).toEqual([...Array<number>(10).fill(200), 429, 429]);
      expect((await read(slow.key, '/revenue-types')).response.headers.get('retry-after')).toMatch(/^\d+$/);
      expect((await read(other.key, '/revenue-types')).status).toBe(200);
      // Keys are not counted with the people behind the same address, but guesses are.
      for (let i = 0; i < 110; i += 1) statuses.push((await read(`petakeu_guess${i}`, '/revenue-types')).status);
      expect([statuses.at(-20), statuses.at(-1)]).toEqual([401, 429]);
      expect((await requestJson(app.baseUrl, '/api/auth/options')).status).toBe(200);
      expect((await read(other.key, '/revenue-types')).status).toBe(200);
      vi.stubEnv('RATE_LIMIT_FACTOR', undefined);
    });

    it('announces its end two weeks ahead, once', async () => {
      await makeKey({ expiresInDays: 10 });
      await makeKey({ name: 'Baru', expiresInDays: 90 });
      await warnAboutExpiringKeys();
      await warnAboutExpiringKeys();
      const { rows } = await pool().query<{ title: string }>('SELECT title FROM notifications WHERE user_id::text = $1', [admin.id]);
      expect(rows).toHaveLength(1);
      expect(rows[0].title).toMatch(/^Kunci API SIPD berakhir pada \d\d-\d\d-\d{4}$/);
    });
  });

  describe('figures', () => {
    it('are the published ones, exact, with nothing reported apart from a reported zero', async () => {
      await publish([['3319', 'Kabupaten Kudus', '2026-05', 'PKB', 1_000_000.25, 2_000_000], ['3319', 'Kabupaten Kudus', '2026-05', 'BBNKB', 500_000, ''], ['3320', 'Kabupaten Jepara', '2026-05', 'PKB', 0, '']]);
      // Confirmed, but nobody has approved it.
      await importRows([HEADER, ['3318', 'Kabupaten Pati', '2026-05', 'PKB', 777, 888], ['3319', 'Kabupaten Kudus', '2026-05', 'PKB', 999, 999]], importer);
      const { key } = await makeKey();
      const { regions, period } = await readAs(integrationRevenue, key, '/revenue?period=2026-05');
      expect([period, regions.length]).toEqual(['2026-05', 514]);
      const of = (code: string) => regions.find((region) => region.code === code);
      expect(of('3319')).toEqual({
        code: '3319', name: 'Kabupaten Kudus', provinceCode: '33', reported: true, gross: '1500000.25', provinceShare: '225000.04', net: '1275000.21',
        byType: [{ type: 'bbnkb', gross: '500000.00', provinceShare: '75000.00', net: '425000.00' }, { type: 'pkb', gross: '1000000.25', provinceShare: '150000.04', net: '850000.21' }],
      });
      expect(of('3320')).toMatchObject({ reported: true, gross: '0.00', net: '0.00' });
      expect(of('3318')).toMatchObject({ reported: false, gross: null, provinceShare: null, net: null, byType: [] });

      const targets = await readAs(integrationTargets, key, '/targets?period=2026-05&province=33');
      expect(targets.regions).toHaveLength(35);
      expect(targets.regions.find((region) => region.code === '3319')).toMatchObject({ target: '2000000.00', byType: [{ type: 'pkb', target: '2000000.00' }] });
      expect(targets.regions.find((region) => region.code === '3318')).toMatchObject({ target: null, byType: [] });

      const pkb = await readAs(integrationRevenue, key, '/revenue?period=2026-05&province=33&type=pkb');
      expect(pkb.regions.find((region) => region.code === '3319')).toMatchObject({ gross: '1000000.25', byType: [{ type: 'pkb' }] });
      const [month, ...others] = await readAs(z.array(integrationPeriod), key, '/periods');
      expect(others).toEqual([]);
      expect(month).toMatchObject({ period: '2026-05', reportedRegions: 2 });
      expect(Date.now() - Date.parse(month.publishedAt!)).toBeLessThan(60_000);
      // Published, but not in the figures yet: the date must not run ahead of them.
      await pool().query('UPDATE approval_workflows SET figures_visible_at = NULL');
      expect((await readAs(z.array(integrationPeriod), key, '/periods'))[0].publishedAt).toBeNull();
      await refreshRevenue();
      expect((await readAs(z.array(integrationPeriod), key, '/periods'))[0].publishedAt).not.toBeNull();
      expect(await readAs(z.array(integrationRegion), key, '/regions')).toHaveLength(552);
      expect((await readAs(z.array(integrationRevenueType), key, '/revenue-types')).map((type) => type.code)).toContain('pkb');
    });

    it('stay within the permissions and the regions of the key', async () => {
      await publish([['3319', 'Kabupaten Kudus', '2026-05', 'PKB', 100, 200], ['3578', 'Kota Surabaya', '2026-05', 'PKB', 300, 400], ['3578', 'Kota Surabaya', '2026-06', 'PKB', 300, 400]]);
      const { key } = await makeKey({ permissions: ['revenue:read'], regionIds: [await regionId('33')] });
      const { regions } = await readAs(integrationRevenue, key, '/revenue?period=2026-05');
      expect(regions).toHaveLength(35);
      expect(new Set(regions.map((region) => region.provinceCode))).toEqual(new Set(['33']));
      expect((await readAs(z.array(integrationRegion), key, '/regions')).length).toBe(36);
      expect(await readAs(z.array(integrationPeriod), key, '/periods')).toMatchObject([{ period: '2026-05', reportedRegions: 1 }]);
      const [outside, unknown] = [await read(key, '/revenue?period=2026-05&province=35'), await read(key, '/revenue?period=2026-05&province=99')];
      expect([outside.status, unknown.status]).toEqual([403, 403]);
      expect(outside.body).toEqual(unknown.body);
      expect((await read(key, '/targets?period=2026-05')).status).toBe(403);
      const narrow = await makeKey({ permissions: [], regionIds: [await regionId('3319')] });
      expect((await read(narrow.key, '/revenue?period=2026-05')).status).toBe(403);
      expect((await read(narrow.key, '/periods')).status).toBe(200);
    });

    it('explain a wrong question, and need not be sent twice', async () => {
      const { key } = await makeKey();
      for (const [query, words] of [['', /period wajib/], ['?period=2026-13', /YYYY-MM/], ['?period=0000-01', /YYYY-MM/], ['?period=2026-05&province=jateng', /kode BPS/], ['?period=2026-05&province=99', /tidak ditemukan/], ['?period=2026-05&type=parkir', /tidak dikenali/], ['?period=2026-05&perod=1', /./], ['?period=2026-05&period=2026-06', /period/]] as const) {
        const { status, body } = await read(key, `/revenue${query}`);
        expect([status, words.test(body.error)], `${query}: ${body.error}`).toEqual([400, true]);
      }
      const first = await read(key, '/revenue?period=2026-05');
      // Not with `fetch`, which tells caches not to answer such a request.
      const again = await new Promise((resolve) => {
        get(`${app.baseUrl}/api/integration/v1/revenue?period=2026-05`, { headers: { Authorization: `Bearer ${key}`, 'If-None-Match': first.response.headers.get('etag')! } }, (res) => resolve(res.resume().statusCode));
      });
      expect(again).toBe(304);
      const document = await fetch(`${app.baseUrl}/api/integration/v1/openapi.json`);
      expect([document.status, ((await document.json()) as { openapi: string }).openapi]).toEqual([200, '3.1.0']);
    });
  });

  describe('a webhook', () => {
    let receiver: Server;
    let url: string;
    let answers: number[];
    let calls: Array<{ headers: IncomingHttpHeaders; body: string; figures: number }>;
    let key: string;

    beforeEach(async () => {
      answers = [];
      calls = [];
      ({ key } = await makeKey());
      receiver = createServer((req, res) => {
        let body = '';
        req.on('data', (part) => { body += String(part); });
        req.on('end', () => void (async () => {
          // What a real receiver does: read the figures at once.
          const { regions } = (await read<z.infer<typeof integrationRevenue>>(key, '/revenue?period=2026-05')).body.data;
          calls.push({ headers: req.headers, body, figures: regions.filter((region) => region.reported).length });
          res.writeHead(answers.shift() ?? 204).end();
        })());
      });
      await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
      url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/petakeu`;
      return () => void receiver.close();
    });
    const make = async () => (await asAdmin<{ data: { webhook: Webhook; secret: string } }>('POST', '/webhooks', { name: 'SIPD', url })).body.data;
    const stateOf = async () => (await asAdmin<{ data: Webhook[] }>('GET', '/webhooks')).body.data[0].deliveries;
    /** As if the time until the next attempt had passed. */
    const later = () => pool().query("UPDATE webhook_deliveries SET next_attempt_at = NOW() WHERE status = 'waiting'");

    it('is called with a signature once the published figures can be read', async () => {
      const { secret, webhook } = await make();
      expect(secret).toMatch(/^whsec_/);
      const { rows } = await pool().query('SELECT to_jsonb(w)::text AS row FROM webhooks w UNION ALL SELECT to_jsonb(a)::text FROM audit_logs a WHERE a.resource = $1', ['webhooks']);
      expect(JSON.stringify(rows)).not.toContain(secret.slice(6));
      await publish([['3319', 'Kabupaten Kudus', '2026-05', 'PKB', 100, ''], ['3320', 'Kabupaten Jepara', '2026-04', 'PKB', 100, '']]);
      expect(await sendDueWebhooks()).toBe(1);
      const [{ headers, body, figures }] = calls;
      expect(figures).toBe(1);
      expect(JSON.parse(body)).toEqual({ type: 'period.published', timestamp: expect.any(String) as string, data: { periods: ['2026-04', '2026-05'], regionCodes: ['3319', '3320'] } });
      expect(headers['webhook-signature']).toBe(signWebhook(secret, String(headers['webhook-id']), Number(headers['webhook-timestamp']), body));
      expect(await stateOf()).toMatchObject([{ type: 'period.published', status: 'delivered', attempts: 1, result: 'Diterima' }]);
      expect(await sendDueWebhooks()).toBe(0);
      expect((await asAdmin('DELETE', `/webhooks/${webhook.id}`)).status).toBe(204);
      expect((await asAdmin('POST', `/webhooks/${webhook.id}/ping`)).status).toBe(404);
    });

    it('is told what changed for the public, and nothing when nothing did', async () => {
      await make();
      const both = (kudus: number) => [['3319', 'Kabupaten Kudus', '2026-05', 'PKB', kudus, ''], ['3320', 'Kabupaten Jepara', '2026-04', 'PKB', 100, '']];
      await publish(both(100));
      await publish(both(150));
      await publish([...both(150), ['3319', 'Kabupaten Kudus', '2026-05', 'BBNKB', '', '']]);
      await sendDueWebhooks();
      // Two that are due together may arrive in either order; their timestamps tell which came first.
      const told = calls.map(({ body }) => JSON.parse(body) as { timestamp: string; data: unknown }).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      expect(told.map((call) => call.data)).toEqual([
        { periods: ['2026-04', '2026-05'], regionCodes: ['3319', '3320'] },
        { periods: ['2026-05'], regionCodes: ['3319'] },
      ]);
    });

    it('is called again with the same id when it fails, and then waits for an administrator', async () => {
      await make();
      answers = [500, 302];
      await publish([['3319', 'Kabupaten Kudus', '2026-05', 'PKB', 100, '']]);
      await sendDueWebhooks();
      expect(await stateOf()).toMatchObject([{ status: 'waiting', attempts: 1, result: 'HTTP 500' }]);
      expect(await sendDueWebhooks()).toBe(0);
      await later();
      await sendDueWebhooks();
      expect(await stateOf()).toMatchObject([{ status: 'waiting', attempts: 2, result: 'HTTP 302' }]);
      receiver.close();
      receiver.closeAllConnections();
      for (let i = 0; i < 5; i += 1) {
        await later();
        await sendDueWebhooks();
      }
      expect(await stateOf()).toMatchObject([{ status: 'failed', attempts: 7, result: 'ECONNREFUSED' }]);
      expect(new Set(calls.map((one) => one.headers['webhook-id'])).size).toBe(1);

      const failed = (await asAdmin<{ data: FailedWork[] }>('GET', '/failed-work')).body.data;
      expect(failed).toMatchObject([{ kind: 'webhook', title: 'Webhook SIPD', person: url, detail: 'ECONNREFUSED' }]);
      expect((await asAdmin('POST', `/failed-work/webhook/${failed[0].id}/retry`)).status).toBe(204);
      expect(await stateOf()).toMatchObject([{ status: 'waiting', attempts: 0 }]);
    });

    it('can be tried out, which is never repeated by itself', async () => {
      const { webhook } = await make();
      answers = [404];
      expect((await asAdmin('POST', `/webhooks/${webhook.id}/ping`)).status).toBe(202);
      await sendDueWebhooks();
      expect(JSON.parse(calls[0].body)).toMatchObject({ type: 'ping', data: {} });
      expect(await stateOf()).toMatchObject([{ type: 'ping', status: 'failed', result: 'HTTP 404' }]);
      expect((await asAdmin<{ data: FailedWork[] }>('GET', '/failed-work')).body.data).toEqual([]);
    });

    it('keeps its secret when AUTH_SECRET changes', async () => {
      const { secret, webhook } = await make();
      const former = process.env.AUTH_SECRET!;
      vi.stubEnv('AUTH_SECRET', 'a-new-secret-that-is-long-enough-for-this');
      vi.stubEnv('AUTH_SECRET_PREVIOUS', former);
      expect(await resealWebhookSecrets()).toBe(1);
      expect(await resealWebhookSecrets()).toBe(0);
      vi.stubEnv('AUTH_SECRET_PREVIOUS', '');
      await pool().query("INSERT INTO webhook_deliveries(webhook_id, type, payload) VALUES ($1, 'ping', '{}')", [webhook.id]);
      await sendDueWebhooks();
      expect(calls[0].headers['webhook-signature']).toBe(signWebhook(secret, String(calls[0].headers['webhook-id']), Number(calls[0].headers['webhook-timestamp']), calls[0].body));
      vi.stubEnv('AUTH_SECRET', former);
    });

    it('cannot be aimed at an internal address', async () => {
      for (const wrong of ['http://contoh.go.id', 'https://localhost/x', 'https://169.254.169.254/latest', 'https://10.0.0.5', 'bukan alamat']) {
        expect((await asAdmin('POST', '/webhooks', { name: 'Salah', url: wrong })).status, wrong).toBe(400);
      }
      await make();
      vi.stubEnv('WEBHOOK_PRIVATE_HOSTS', '');
      await publish([['3319', 'Kabupaten Kudus', '2026-05', 'PKB', 100, '']]);
      await sendDueWebhooks();
      expect(calls).toEqual([]);
      expect((await stateOf())[0].result).toMatch(/jaringan internal/);
      vi.stubEnv('WEBHOOK_PRIVATE_HOSTS', '127.0.0.1');
    });
  });
});
