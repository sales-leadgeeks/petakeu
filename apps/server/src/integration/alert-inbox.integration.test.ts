import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { createApp } from '../server';
import { RESOLVED_NOTE, evaluateAlerts, sendAlertDigest } from '../services/alert-service';
import { sendDueMails } from '../services/mail-outbox';
import { clearScopeCache } from '../services/scope-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';
import { startMailServer } from '../test-utils/mail-server';
import { admin, importRows, resetRevenue } from '../test-utils/revenue-fixtures';

import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { TestMailServer } from '../test-utils/mail-server';
import type { Alert, AlertPage } from '../types/alert';
import type { AppNotification } from '../types/notification';

const HEADER = ['Kode BPS', 'Wilayah', 'Periode', 'Nominal'];
type Listing = { data: Alert[]; meta: Omit<AlertPage, 'items'> };

describe('alert inbox', () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let mail: TestMailServer;
  const api = <T>(who: TestAccount, method: string, path: string, body?: unknown) =>
    requestJson<T>(app.baseUrl, `/api${path}`, { method, headers: { Authorization: who.header, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const alerts = async (who: TestAccount, query = '') => (await api<Listing>(who, 'GET', `/alerts${query}`)).body;
  const unread = async (who: TestAccount) => (await api<{ data: { alerts: number } }>(who, 'GET', '/notifications/summary')).body.data.alerts;

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('ALERTS_MIN_COVERAGE', '0');
    app = await listenApp(await createApp());
    mail = await startMailServer();
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    mail.received.length = 0;
    clearScopeCache();
    await removeTestAccounts();
    await getPgPool().query('DELETE FROM outgoing_mails');
    await resetRevenue();
    // Kudus reports zero: red. Surabaya falls to a third of its average: orange. Jepara is fine.
    await importRows([
      HEADER, ['3319', 'Kabupaten Kudus', '2026-03', 0],
      ...['2026-01', '2026-02'].map((month) => ['3578', 'Kota Surabaya', month, 9e9]), ['3578', 'Kota Surabaya', '2026-03', 3e9],
      ...['2026-01', '2026-02', '2026-03'].map((month) => ['3320', 'Kabupaten Jepara', month, 5e9]),
    ], admin);
    expect(await evaluateAlerts('2026-03')).toMatchObject({ evaluated: 2, created: 2, resolved: 0 });
  });
  afterAll(async () => {
    if (mail) await mail.close();
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) await resetRevenue();
    await closeIntegrationClients();
  });

  it('gets one alert per region, month and category, and closes those that no longer hold', async () => {
    expect(await evaluateAlerts('2026-03')).toMatchObject({ evaluated: 2, created: 0, resolved: 0 });
    const viewer = await testAccount('viewer');
    expect((await alerts(viewer)).data.map((alert) => [alert.regionName, alert.category, alert.irf, alert.status])).toEqual([['Kabupaten Kudus', 'red', 80, 'open'], ['Kota Surabaya', 'orange', 40, 'open']]);
    // A corrected file: Kudus did collect something, and in line with other months.
    await importRows([HEADER, ['3319', 'Kabupaten Kudus', '2026-01', 5e9], ['3319', 'Kabupaten Kudus', '2026-02', 5e9], ['3319', 'Kabupaten Kudus', '2026-03', 5e9]], admin);
    expect(await evaluateAlerts('2026-03')).toMatchObject({ evaluated: 1, created: 0, resolved: 1 });
    const closed = await alerts(viewer, '?status=closed');
    expect(closed.data).toMatchObject([{ regionName: 'Kabupaten Kudus', statusNote: RESOLVED_NOTE, statusChangedBy: 'Sistem' }]);
    expect(closed.meta.counts).toEqual({ open: 1, acknowledged: 0, closed: 1 });
  });

  it('stays silent when it is switched off or too few regions reported', async () => {
    vi.stubEnv('ALERTS_MIN_COVERAGE', '0.8');
    expect(await evaluateAlerts('2026-03')).toMatchObject({ skipped: 'coverage', reported: 3 });
    vi.stubEnv('ALERTS_MIN_COVERAGE', '0');
    vi.stubEnv('ALERTS_ENABLED', 'false');
    expect(await evaluateAlerts('2026-03')).toMatchObject({ skipped: 'disabled' });
    vi.stubEnv('ALERTS_ENABLED', 'true');
    await expect(evaluateAlerts('Maret')).rejects.toThrow(/Invalid alert period/);
  });

  it('shows and counts only the own regions, read by each person apart', async () => {
    const [everywhere, kudus] = [await testAccount('viewer', 'Ani'), await testAccount('viewer', 'Budi', ['3319'])];
    expect([await unread(everywhere), await unread(kudus)]).toEqual([2, 1]);
    const [red] = (await alerts(everywhere, '?category=red')).data;
    const [orange] = (await alerts(everywhere, '?category=orange')).data;
    expect((await alerts(kudus)).data.map((alert) => alert.id)).toEqual([red.id]);

    // An alert about another region cannot be marked, not even by its id.
    expect((await api(kudus, 'POST', '/alerts/read', { ids: [orange.id] })).status).toBe(204);
    const { rows } = await getPgPool().query('SELECT 1 FROM alert_reads WHERE alert_id = $1', [orange.id]);
    expect(rows).toEqual([]);
    await api(everywhere, 'POST', '/alerts/read', { ids: [red.id] });
    expect([await unread(everywhere), await unread(kudus)]).toEqual([1, 1]);
    expect((await alerts(everywhere, '?unread=true')).data.map((alert) => alert.id)).toEqual([orange.id]);
    await api(everywhere, 'POST', '/alerts/read', {});
    expect([await unread(everywhere), await unread(kudus)]).toEqual([0, 1]);
  });

  it('is acknowledged, assigned and reopened by those who may, and every step is audited', async () => {
    const [ani, budi, siti, tono] = [await testAccount('operator', 'Ani', ['3319']), await testAccount('operator', 'Budi', ['3578']), await testAccount('admin', 'Siti'), await testAccount('viewer', 'Tono')];
    const [red] = (await alerts(siti, '?category=red')).data;
    const path = `/alerts/${red.id}`;
    expect((await api(tono, 'POST', `${path}/acknowledge`, {})).status).toBe(403);
    // For Budi this alert does not exist.
    for (const [method, step, body] of [['POST', 'acknowledge', {}], ['POST', 'reopen', {}], ['POST', 'assign', { userId: null }], ['GET', 'assignees', undefined]] as const) {
      expect((await api(budi, method, `${path}/${step}`, body)).status, step).toBe(404);
    }

    const people = await api<{ data: Array<{ name: string }> }>(siti, 'GET', `${path}/assignees`);
    const names = people.body.data.map((person) => person.name);
    expect([names.includes('Ani'), names.includes('Siti'), names.includes('Budi'), names.includes('Tono')]).toEqual([true, true, false, false]);
    expect((await api(siti, 'POST', `${path}/assign`, { userId: budi.id })).status).toBe(400);
    expect((await api(siti, 'POST', `${path}/assign`, { userId: tono.id })).status).toBe(400);
    expect((await api<{ data: Alert }>(siti, 'POST', `${path}/assign`, { userId: ani.id })).body.data.assignee).toEqual({ id: ani.id, name: 'Ani' });
    const messages = (await api<{ data: AppNotification[] }>(ani, 'GET', '/notifications')).body.data;
    expect(messages).toMatchObject([{ title: 'Peringatan untuk Kabupaten Kudus ditugaskan kepada Anda', body: 'Kabupaten Kudus berstatus Merah (skor 80) pada Maret 2026.', link: '/alerts?milik=saya' }]);
    expect((await alerts(ani, '?assigned=me')).data).toHaveLength(1);
    expect((await alerts(siti, '?assigned=me')).data).toHaveLength(0);

    const done = await api<{ data: Alert }>(ani, 'POST', `${path}/acknowledge`, { note: 'Sudah dihubungi' });
    expect(done.body.data).toMatchObject({ status: 'acknowledged', statusNote: 'Sudah dihubungi', statusChangedBy: 'Ani', read: true });
    expect((await api(ani, 'POST', `${path}/acknowledge`, {})).status).toBe(409);
    expect(await unread(siti)).toBe(1);
    // An acknowledged alert is not closed by the next evaluation, and not raised again.
    expect(await evaluateAlerts('2026-03')).toMatchObject({ created: 0, resolved: 0 });

    await api(siti, 'POST', '/alerts/read', { ids: [red.id] });
    expect((await api<{ data: Alert }>(siti, 'POST', `${path}/reopen`, {})).body.data).toMatchObject({ status: 'open', statusNote: null });
    expect((await api(siti, 'POST', `${path}/reopen`, {})).status).toBe(409);
    // New again for everyone but the one who reopened it.
    expect([await unread(ani), await unread(siti)]).toEqual([1, 1]);

    const audit = await getPgPool().query<{ event: string }>("SELECT event FROM audit_logs WHERE resource_id = $1 AND event LIKE 'alert.%' ORDER BY timestamp", [red.id]);
    expect(audit.rows.map((row) => row.event)).toEqual(['alert.assigned', 'alert.acknowledged', 'alert.reopened']);
  });

  it('goes out as one morning summary, about the own regions only', async () => {
    const [ani, budi, siti] = [await testAccount('operator', 'Ani', ['3319']), await testAccount('operator', 'Budi', ['3320']), await testAccount('admin', 'Siti')];
    for (const person of [ani, budi]) await api(person, 'PUT', '/notifications/preferences/alert_digest', { inApp: false, email: true });
    expect(await Promise.all([sendAlertDigest(), sendAlertDigest()]).then((sent) => sent.reduce((sum, n) => sum + n, 0))).toBe(1);
    await sendDueMails(async () => undefined);
    expect(mail.received.map((message) => [message.to, message.subject])).toEqual([[ani.email, '[Petakeu] 1 peringatan fiskal baru: 1 Merah, 0 Oranye']]);
    expect(mail.received[0].raw).toContain('Kabupaten Kudus');
    expect(mail.received[0].raw).not.toContain('Surabaya');
    // Told once.
    await api(siti, 'PUT', '/notifications/preferences/alert_digest', { inApp: false, email: true });
    expect(await sendAlertDigest()).toBe(0);
  });
});
