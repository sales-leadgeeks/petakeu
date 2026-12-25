import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { createApp } from '../server';
import { approveWorkflow, getWorkflow, publishWorkflow, reviewWorkflow, submitUpload } from '../services/approval-service';
import { queueMails, sendDueMails } from '../services/mail-outbox';
import { notify, purgeOldMessages } from '../services/notification-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';
import { startMailServer } from '../test-utils/mail-server';
import { importRows, resetRevenue } from '../test-utils/revenue-fixtures';

import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { TestMailServer } from '../test-utils/mail-server';
import type { AppNotification, NotificationPreference } from '../types/notification';

const send = () => sendDueMails(async () => undefined);

describe('messages to people', () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let mail: TestMailServer;

  const api = <T>(who: TestAccount, method: string, path: string, body?: unknown) =>
    requestJson<T>(app.baseUrl, `/api${path}`, { method, headers: { Authorization: who.header, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const inbox = async (who: TestAccount) => (await api<{ data: AppNotification[] }>(who, 'GET', '/notifications')).body.data;
  const outbox = async () => (await getPgPool().query<{ status: string; attempts: number; last_error: string | null }>('SELECT status, attempts, last_error FROM outgoing_mails ORDER BY created_at')).rows;

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    app = await listenApp(await createApp());
    mail = await startMailServer();
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    mail.mood = 'accept';
    mail.received.length = 0;
    await getPgPool().query('DELETE FROM outgoing_mails');
    await removeTestAccounts();
  });
  afterAll(async () => {
    if (mail) await mail.close();
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) {
      await getPgPool().query('DELETE FROM outgoing_mails');
      await resetRevenue();
    }
    await closeIntegrationClients();
  });

  it('follow an upload from submission to publication, each to the people concerned', async () => {
    await resetRevenue();
    const [admin, other, operator, viewer] = [await testAccount('admin', 'Dewi'), await testAccount('admin', 'Sari'), await testAccount('operator', 'Budi'), await testAccount('viewer', 'Tono')];
    await api(other, 'PUT', '/notifications/preferences/approval', { inApp: true, email: false });
    const gone = await testAccount('admin', 'Mantan');
    await getPgPool().query('UPDATE users SET disabled_at = NOW() WHERE id = $1', [gone.id]);

    const uploadId = await importRows([['Kode BPS', 'Wilayah', 'Periode', 'Nominal'], ['3319', 'Kabupaten Kudus', '2026-01', 5e9]], operator);
    const { id } = await submitUpload(uploadId, operator);
    expect((await inbox(admin)).map((item) => [item.title, item.link])).toEqual([['Unggahan uji.xlsx menunggu tinjauan', '/admin/approvals']]);
    expect((await inbox(admin))[0].body).toBe('Budi mengajukan uji.xlsx untuk Januari 2026 untuk disetujui.');
    expect([(await inbox(other)).length, (await inbox(operator)).length, (await inbox(viewer)).length]).toEqual([1, 0, 0]);

    await reviewWorkflow(id, admin, { notes: 'Periksa <b>Kudus</b>' });
    await approveWorkflow(id, admin);
    await publishWorkflow(id, admin);
    expect((await getWorkflow(id)).status).toBe('published');
    expect((await inbox(operator)).map((item) => item.title)).toEqual(['Unggahan uji.xlsx dipublikasikan', 'Unggahan uji.xlsx disetujui', 'Catatan peninjau untuk uji.xlsx']);

    await send();
    expect(mail.received.map((message) => [message.to, message.subject]).sort()).toEqual([
      [admin.email, '[Petakeu] Unggahan uji.xlsx menunggu tinjauan'],
      [operator.email, '[Petakeu] Catatan peninjau untuk uji.xlsx'],
      [operator.email, '[Petakeu] Unggahan uji.xlsx dipublikasikan'],
      [operator.email, '[Petakeu] Unggahan uji.xlsx disetujui'],
    ].sort());
    // Notes are text, never markup.
    expect(mail.received.find((message) => message.subject.includes('Catatan'))!.raw).toContain('&lt;b&gt;Kudus&lt;/b&gt;');
  });

  it('go to somebody else for approval than whoever brought the file in, as long as there is somebody', async () => {
    await resetRevenue();
    const [dewi, sari, budi] = [await testAccount('admin', 'Dewi'), await testAccount('admin', 'Sari'), await testAccount('operator', 'Budi')];
    const file = async (month: string, uploader: typeof dewi, submitter: typeof dewi) => {
      const uploadId = await importRows([['Kode BPS', 'Wilayah', 'Periode', 'Nominal'], ['3319', 'Kabupaten Kudus', month, 5e9]], uploader);
      const { id } = await submitUpload(uploadId, submitter);
      await reviewWorkflow(id, dewi);
      return id;
    };
    const own = async (person: typeof dewi) => {
      const { data } = (await api<{ data: Array<{ id: string; ownUpload: boolean }> }>(person, 'GET', '/approvals')).body;
      return Object.fromEntries(data.map((item) => [item.id, item.ownUpload]));
    };
    const [uploaded, submitted, saved] = [await file('2026-01', dewi, sari), await file('2026-02', budi, dewi), await file('2026-03', budi, budi)];
    await getPgPool().query('UPDATE uploads SET confirmed_by = $2 WHERE id = (SELECT upload_id FROM approval_workflows WHERE id = $1)', [saved, dewi.id]);
    expect(await own(dewi)).toEqual({ [uploaded]: true, [submitted]: false, [saved]: true });
    expect(await own(sari)).toEqual({ [uploaded]: false, [submitted]: false, [saved]: false });
    for (const id of [uploaded, saved]) await expect(approveWorkflow(id, dewi)).rejects.toMatchObject({ statusCode: 409, details: { code: 'OWN_UPLOAD' } });
    // Whoever submits a colleague's file is the second person already.
    await approveWorkflow(submitted, dewi);
    // An office that decided otherwise, or has nobody else.
    vi.stubEnv('APPROVAL_BY_SECOND_PERSON', 'false');
    expect((await own(dewi))[uploaded]).toBe(false);
    vi.stubEnv('APPROVAL_BY_SECOND_PERSON', '');
    const away = await getPgPool().query<{ id: string }>("UPDATE users SET disabled_at = NOW() WHERE role = 'admin' AND disabled_at IS NULL AND id <> ALL($1::uuid[]) RETURNING id::text", [[dewi.id, sari.id]]);
    try {
      // Both administrators of an office brought it in: one uploaded, the other saved it.
      await getPgPool().query('UPDATE uploads SET created_by = $2 WHERE id = (SELECT upload_id FROM approval_workflows WHERE id = $1)', [saved, sari.id]);
      expect([(await own(dewi))[saved], (await own(sari))[saved], (await own(dewi))[uploaded]]).toEqual([false, false, true]);
      await approveWorkflow(saved, dewi);
      await getPgPool().query('UPDATE users SET disabled_at = NOW() WHERE id = $1', [sari.id]);
      expect((await own(dewi))[uploaded]).toBe(false);
      await approveWorkflow(uploaded, dewi);
    } finally {
      await getPgPool().query('UPDATE users SET disabled_at = NULL WHERE id = ANY($1::uuid[])', [away.rows.map(({ id }) => id)]);
    }
  });

  it('exist only when what they are about does', async () => {
    const admin = await testAccount('admin');
    await expect(inTransaction(async (client) => {
      await notify(client, { ids: [admin.id] }, { kind: 'schedule', title: 'Tidak jadi' });
      throw new Error('batal');
    })).rejects.toThrow('batal');
    expect([await inbox(admin), await outbox()]).toEqual([[], []]);
    // The same event told twice arrives once.
    for (let turn = 0; turn < 2; turn += 1) await notify(getPgPool(), { ids: [admin.id, 'bukan-uuid'] }, { kind: 'schedule', title: 'Sekali', dedupeKey: 'uji:1' });
    expect([(await inbox(admin)).length, (await outbox()).length]).toEqual([1, 1]);
  });

  describe('by e-mail', () => {
    const queue = (recipient = 'a@contoh.go.id') => queueMails(getPgPool(), [{ kind: 'uji', recipient, subject: 'Uji', paragraphs: ['Halo'], link: { label: 'Buka', path: '/reports' } }]);

    it('are sent once, however many processes look for them', async () => {
      for (let n = 0; n < 12; n += 1) await queue(`a${n}@contoh.go.id`);
      await Promise.all([send(), send(), send()]);
      expect(mail.received.map((message) => message.to).sort()).toEqual(Array.from({ length: 12 }, (_, n) => `a${n}@contoh.go.id`).sort());
      expect((await outbox()).every((row) => row.status === 'sent' && row.attempts === 1)).toBe(true);
      expect(mail.received[0].raw).toContain('/reports');
    });

    it.each([
      [550, 'failed', 'an address that does not exist is not tried again'],
      [451, 'waiting', 'a server that asks for patience gets another try later'],
      ['hang-up-at-once', 'waiting', 'a server that is down gets another try later'],
      ['hang-up-at-recipient', 'waiting', 'a server that goes away before the message gets another try later'],
      ['hang-up-in-message', 'unknown', 'a message that may have arrived is not sent again'],
    ] as const)('%s: %s', async (mood, status, _why) => {
      mail.mood = mood;
      await queue();
      const undelivered = vi.fn(async () => undefined);
      await sendDueMails(undelivered);
      expect(await outbox()).toMatchObject([{ status, attempts: 1 }]);
      mail.mood = 'accept';
      // Not due yet, or never again.
      await send();
      expect(mail.received).toEqual([]);
      await getPgPool().query("UPDATE outgoing_mails SET next_attempt_at = NOW()");
      await send();
      expect(mail.received).toHaveLength(status === 'waiting' ? 1 : 0);
    });

    it('are given up after six tries, and not resent after a crash', async () => {
      mail.mood = 451;
      await queue();
      for (let attempt = 0; attempt < 7; attempt += 1) {
        await send();
        await getPgPool().query("UPDATE outgoing_mails SET next_attempt_at = NOW()");
      }
      expect(await outbox()).toMatchObject([{ status: 'failed', attempts: 6 }]);
      await getPgPool().query("UPDATE outgoing_mails SET status = 'sending', claimed_at = NOW() - INTERVAL '11 minutes'");
      mail.mood = 'accept';
      await send();
      expect([(await outbox())[0].status, mail.received]).toEqual(['unknown', []]);
    });

    it('wait for the right password instead of being thrown away', async () => {
      vi.stubEnv('SMTP_USER', 'petakeu');
      vi.stubEnv('SMTP_PASS', 'salah');
      await queue();
      // A server without encryption never gets to see it.
      await send();
      expect([await outbox(), mail.logins]).toMatchObject([[{ status: 'waiting', last_error: expect.stringContaining('TLS') }], 0]);
      const encrypted = await startMailServer({ encrypted: true });
      try {
        await getPgPool().query('UPDATE outgoing_mails SET next_attempt_at = NOW()');
        await send();
        expect([await outbox(), encrypted.logins]).toMatchObject([[{ status: 'waiting', last_error: expect.stringContaining('535') }], 1]);
      } finally {
        await encrypted.close();
        vi.stubEnv('SMTP_USER', '');
      }
    });

    it('are not sent again when only the note about it fails', async () => {
      await getPgPool().query(`CREATE FUNCTION it_break_sent() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'it'; END $$;
        CREATE TRIGGER it_break_sent BEFORE UPDATE ON outgoing_mails FOR EACH ROW WHEN (NEW.status = 'sent') EXECUTE FUNCTION it_break_sent()`);
      try {
        await queue();
        await send();
      } finally {
        await getPgPool().query('DROP TRIGGER it_break_sent ON outgoing_mails; DROP FUNCTION it_break_sent()');
      }
      expect([(await outbox())[0].status, mail.received.length]).toEqual(['sending', 1]);
      await getPgPool().query("UPDATE outgoing_mails SET next_attempt_at = NOW(), claimed_at = NOW() - INTERVAL '11 minutes'");
      await send();
      expect([(await outbox())[0].status, mail.received.length]).toEqual(['unknown', 1]);
    });

    it('stay for the next start when the server is being stopped', async () => {
      // With the statistics of a table that was empty PostgreSQL chooses another plan, and the limit must hold there as well.
      await getPgPool().query('ANALYZE outgoing_mails');
      for (let n = 0; n < 12; n += 1) await queue(`a${n}@contoh.go.id`);
      const sent = await sendDueMails(async () => undefined, () => mail.received.length > 0);
      expect([sent, mail.received.map(({ to }) => to).sort(), (await outbox()).map(({ status, attempts }) => `${status} ${attempts}`)]).toMatchObject([5, { length: 5 }, { length: 12 }]);
      expect((await outbox()).filter((row) => row.status === 'waiting')).toHaveLength(7);
    });

    it('are not collected while there is no mail server', async () => {
      const port = process.env.SMTP_PORT;
      vi.stubEnv('SMTP_HOST', '');
      expect(await queue()).toBe(0);
      vi.stubEnv('SMTP_HOST', '127.0.0.1');
      vi.stubEnv('SMTP_PORT', port ?? '');
      expect(await outbox()).toEqual([]);
    });
  });

  it('are read, counted and chosen by their owner alone', async () => {
    const [ani, budi] = [await testAccount('viewer', 'Ani'), await testAccount('viewer', 'Budi')];
    for (let n = 1; n <= 32; n += 1) await notify(getPgPool(), { ids: [ani.id] }, { kind: 'report', title: `Laporan ${n}` });
    await notify(getPgPool(), { ids: [budi.id] }, { kind: 'report', title: 'Milik Budi' });
    type Summary = { data: { messages: number; alerts: number } };
    const unread = async (who: TestAccount) => (await api<Summary>(who, 'GET', '/notifications/summary')).body.data.messages;
    expect([await unread(ani), await unread(budi)]).toEqual([32, 1]);

    const first = await api<{ data: AppNotification[]; meta: { hasMore: boolean } }>(ani, 'GET', '/notifications');
    expect([first.body.data.length, first.body.data[0].title, first.body.meta.hasMore]).toEqual([30, 'Laporan 32', true]);
    const rest = await api<{ data: AppNotification[]; meta: { hasMore: boolean } }>(ani, 'GET', `/notifications?before=${first.body.data[29].id}`);
    expect([rest.body.data.map((item) => item.title), rest.body.meta.hasMore]).toEqual([['Laporan 2', 'Laporan 1'], false]);

    const [budis] = await inbox(budi);
    expect((await api(ani, 'POST', '/notifications/read', { ids: [first.body.data[0].id, budis.id] })).status).toBe(204);
    expect([await unread(ani), await unread(budi)]).toEqual([31, 1]);
    await api(ani, 'POST', '/notifications/read', {});
    expect([await unread(ani), await unread(budi)]).toEqual([0, 1]);

    const choices = async (who: TestAccount) => (await api<{ data: NotificationPreference[] }>(who, 'GET', '/notifications/preferences')).body.data;
    expect((await choices(ani)).map((choice) => [choice.kind, choice.inApp, choice.email])).toEqual([['alert_digest', null, false], ['report', true, false]]);
    expect((await api(ani, 'PUT', '/notifications/preferences/report', { inApp: false, email: true })).status).toBe(200);
    await notify(getPgPool(), { ids: [ani.id, budi.id] }, { kind: 'report', title: 'Setelah memilih' });
    expect([await unread(ani), await unread(budi)]).toEqual([0, 2]);
    expect(await outbox()).toHaveLength(1);
    expect((await api(ani, 'PUT', '/notifications/preferences/rahasia', { inApp: true, email: true })).status).toBe(404);
  });

  it('are forgotten when they are old', async () => {
    const ani = await testAccount('viewer');
    await notify(getPgPool(), { ids: [ani.id] }, { kind: 'report', title: 'Lama' });
    await notify(getPgPool(), { ids: [ani.id] }, { kind: 'report', title: 'Baru' });
    await getPgPool().query("UPDATE notifications SET created_at = NOW() - INTERVAL '400 days', read_at = NOW() - INTERVAL '200 days' WHERE title = 'Lama'");
    await purgeOldMessages();
    expect((await inbox(ani)).map((item) => item.title)).toEqual(['Baru']);
  });
});
