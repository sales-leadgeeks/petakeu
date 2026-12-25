import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { trustedProxies } from '../config/trust-proxy';
import { getPgPool } from '../db/postgres';
import * as redis from '../db/redis';
import { apiLimit, byAddress, clientNetwork, rateLimit } from '../middleware/rate-limit';
import { createApp } from '../server';
import { authHeader, closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts } from '../test-utils/integration';
import { errorHandler } from '../utils/error-handler';

import type { AppServer, IntegrationGate } from '../test-utils/integration';

describe('visitor networks', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:aaaa::1', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    [undefined, 'unknown'],
  ])('%s counts as %s', (ip, network) => expect(clientNetwork(ip)).toBe(network));
});

describe('rate limits', () => {
  let gate: IntegrationGate = { available: false };
  const servers: AppServer[] = [];
  let name = '';

  /** Another process of the same installation. */
  async function start(): Promise<AppServer> {
    const app = express();
    app.set('trust proxy', trustedProxies());
    app.get('/', rateLimit({ name, limit: 3, windowSeconds: 60, keyOf: byAddress }), (_req, res) => void res.send('ok'));
    app.use(errorHandler);
    const server = await listenApp(app);
    servers.push(server);
    return server;
  }
  const statuses = async (server: AppServer, times: number, headers: Record<string, string> = {}) =>
    Promise.all(Array.from({ length: times }, () => fetch(`${server.baseUrl}/`, { headers }).then((response) => response.status)));
  const tally = (list: number[]) => [list.filter((status) => status === 200).length, list.filter((status) => status === 429).length];

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
  });
  beforeEach(({ skip }) => {
    if (!gate.available) skip(gate.reason);
    name = `uji-${process.pid}-${Date.now()}-${Math.random()}`;
    vi.stubEnv('RATE_LIMIT_FACTOR', '1');
    vi.stubEnv('TRUST_PROXY', '');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await Promise.all(servers.map(({ server }) => closeServer(server)));
    if (gate.available) await removeTestAccounts();
    await closeIntegrationClients();
  });

  it('count for all processes together, also at the same moment', async () => {
    const [first, second] = [await start(), await start()];
    const answers = await Promise.all([statuses(first, 5), statuses(second, 5)]);
    expect(tally(answers.flat())).toEqual([3, 7]);
    const refused = await fetch(`${first.baseUrl}/`);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(50);
    expect(await refused.json()).toMatchObject({ error: expect.stringMatching(/Terlalu banyak permintaan. Coba lagi dalam/), details: { code: 'RATE_LIMITED' } });
  });

  it('cannot be dodged by inventing an address', async () => {
    const server = await start();
    expect(tally(await Promise.all([1, 2, 3, 4, 5].flatMap((n) => statuses(server, 1, { 'x-forwarded-for': `198.51.100.${n}` }))).then((lists) => lists.flat()))).toEqual([3, 2]);
  });

  it('tell visitors apart behind a trusted proxy, by the address the proxy saw', async () => {
    vi.stubEnv('TRUST_PROXY', '1');
    const server = await start();
    expect(tally(await statuses(server, 4, { 'x-forwarded-for': '198.51.100.1' }))).toEqual([3, 1]);
    expect(tally(await statuses(server, 1, { 'x-forwarded-for': '198.51.100.2' }))).toEqual([1, 0]);
    // What the visitor wrote in front of it does not count.
    expect(tally(await statuses(server, 1, { 'x-forwarded-for': '10.0.0.9, 198.51.100.1' }))).toEqual([0, 1]);
  });

  it.each([
    ['refuses', () => Promise.reject(new Error('redis away'))],
    ['hangs', () => new Promise<never>(() => undefined)],
  ])('still hold, without delay, when Redis %s', async (_how, answer) => {
    vi.useFakeTimers({ now: Date.now() + 3_600_000 * Math.ceil(Math.random() * 1000), toFake: ['Date'] });
    // The rest that an earlier test caused is over by this clock.
    const chain = { incr: () => chain, expire: () => chain, ttl: () => chain, exec: answer };
    const away = vi.spyOn(redis.getRedisClient(), 'multi').mockReturnValue(chain as never);
    try {
      const server = await start();
      const begin = process.hrtime.bigint();
      expect(tally([...(await statuses(server, 2)), ...(await statuses(server, 1)), ...(await statuses(server, 2))])).toEqual([3, 2]);
      // The first requests wait a moment; the ones after them do not ask Redis at all.
      expect(Number(process.hrtime.bigint() - begin) / 1e6).toBeLessThan(1_000);
      expect(away.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      away.mockRestore();
      vi.useRealTimers();
    }
  });

  it('count only failures where success is no reason for worry', async () => {
    const app = express();
    let status = 200;
    app.get('/', rateLimit({ name, limit: 3, windowSeconds: 60, keyOf: byAddress, failuresOnly: true }), (_req, res) => void res.status(status).send('x'));
    app.use(errorHandler);
    const server = await listenApp(app);
    servers.push(server);
    for (let round = 0; round < 4; round += 1) expect(await statuses(server, 2)).toEqual([200, 200]);
    status = 401;
    expect((await statuses(server, 6)).filter((answer) => answer === 401)).toHaveLength(3);
    status = 200;
    expect(await statuses(server, 1)).toEqual([429]);
  });

  it('count signed-in people one by one, also behind one office address', async () => {
    vi.stubEnv('RATE_LIMIT_FACTOR', '0.001');
    const app = express();
    app.get('/', apiLimit, (_req, res) => void res.send('ok'));
    app.use(errorHandler);
    const server = await listenApp(app);
    servers.push(server);
    const [ani, budi] = [await authHeader('viewer'), await authHeader('operator')];
    expect(tally(await statuses(server, 5, { authorization: ani }))).toEqual([3, 2]);
    expect(tally(await statuses(server, 3, { authorization: budi }))).toEqual([3, 0]);
    // An invented token does not make a new person.
    const strangers = await Promise.all([1, 2, 3, 4, 5].map((n) => statuses(server, 1, { authorization: `Bearer palsu${n}` })));
    expect(tally(strangers.flat())[0]).toBeLessThanOrEqual(3);
  });

  it('leave no address out because somebody sends something like a key, and visitors nothing in the audit trail', async () => {
    vi.stubEnv('RATE_LIMIT_FACTOR', '0.001');
    vi.stubEnv('TRUST_PROXY', '1');
    const server = await listenApp(await createApp());
    servers.push(server);
    const entries = async () => (await getPgPool().query<{ count: number }>('SELECT COUNT(*)::int AS count FROM audit_logs')).rows[0].count;
    const before = await entries();
    const network = Math.floor(Math.random() * 250);
    let visitor = 0;
    for (const [method, address] of [['POST', '/api/integration/x'], ['POST', '/api/integration/v1/x'], ['GET', '/api/integration/v1/openapi.json'], ['GET', '/api/Integration/V1/OpenAPI.json'], ['PUT', '/api/integration/v1/regions'], ['POST', '/api/nowhere'], ['POST', '/api/uploads']]) {
      visitor += 1;
      const headers = { authorization: 'Bearer petakeu_bukan-kunci', 'x-forwarded-for': `10.77.${network}.${visitor}` };
      const answers = await Promise.all(Array.from({ length: 6 }, (_, index) => fetch(`${server.baseUrl}${address}?${'a'.repeat(5000)}=${index}`, { method, headers }).then((response) => response.status)));
      expect(answers.filter((status) => status === 429).length, `${method} ${address}`).toBeGreaterThanOrEqual(3);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await entries()).toBe(before);
  });

  it('can be widened or switched off', async () => {
    vi.stubEnv('RATE_LIMIT_FACTOR', '2');
    expect(tally(await statuses(await start(), 8))).toEqual([6, 2]);
    vi.stubEnv('RATE_LIMIT_FACTOR', '0');
    expect(tally(await statuses(await start(), 8))).toEqual([8, 0]);
  });
});
