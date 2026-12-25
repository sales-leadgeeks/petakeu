import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { adminLink } from '../cli/create-admin';
import { getPgPool } from '../db/postgres';
import { createApp } from '../server';
import { Browser, PASSWORD, acceptLink, tokenIn } from '../test-utils/browser';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure } from '../test-utils/integration';

import type { AddressInfo } from 'node:net';
import type { AppServer, IntegrationGate } from '../test-utils/integration';
import type { ManagedUser, OpenInvite } from '../types/user';

const DOMAIN = 'users.invalid';
const NEW_PASSWORD = 'trombon senja lumut';

async function cleanUp() {
  const pool = getPgPool();
  await pool.query('DELETE FROM user_region_scopes WHERE user_sub IN (SELECT id::text FROM users WHERE email LIKE $1)', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM user_invites WHERE email LIKE $1', [`%@${DOMAIN}`]);
}

describe('user administration', { timeout: 30_000 }, () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let admin: Browser;
  let adminId: string;
  let regions: Record<'jatim' | 'jabar' | 'surabaya', string>;

  const email = (name: string) => `${name}@${DOMAIN}`;
  const users = async () =>
    ((await admin.send('GET', '/users')).body.data as unknown as ManagedUser[]).filter((user) => user.email.endsWith(`@${DOMAIN}`));

  /** Invites through the API and accepts, as people do. */
  async function invited(name: string, role: string, regionIds: string[] = [], by = admin) {
    const answer = await by.send('POST', '/users/invites', { email: email(name), name, role, regionIds });
    expect(answer.status).toBe(200);
    return acceptLink(app.baseUrl, String(answer.body.data?.link), name);
  }

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('SMTP_HOST', '');
    app = await listenApp(await createApp());
    const { rows } = await getPgPool().query<{ code_bps: string; id: string }>(
      "SELECT code_bps, id::text AS id FROM regions WHERE code_bps IN ('35', '32', '3578')",
    );
    const id = (code: string) => rows.find((row) => row.code_bps === code)!.id;
    regions = { jatim: id('35'), jabar: id('32'), surabaya: id('3578') };
  });

  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await cleanUp();
    ({ browser: admin, id: adminId } = await acceptLink(app.baseUrl, (await adminLink(email('admin'), 'Admin')).link, 'Admin Utama'));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) await cleanUp();
    await closeIntegrationClients();
  });

  it('invites someone with a role and regions that apply from the first request', async () => {
    const { browser, id } = await invited('operator', 'operator', [regions.jatim, regions.jatim]);
    expect((await browser.send('GET', '/me')).body.data).toMatchObject({
      role: 'operator',
      scope: { unrestricted: false, regions: [{ regionId: regions.jatim, name: 'Jawa Timur', level: 1 }] },
    });
    expect((await users()).find((user) => user.id === id)).toMatchObject({
      name: 'operator', role: 'operator', disabled: false, activeSessions: 1, regions: [{ name: 'Jawa Timur' }],
    });
    expect((await admin.send('GET', '/users/invites')).body.data).toEqual([]);

    // Nobody else may administer accounts.
    for (const [method, path] of [['GET', '/users'], ['GET', '/users/invites'], ['PATCH', `/users/${adminId}`], ['POST', `/users/${adminId}/reset-password`]]) {
      expect((await browser.send(method, path, method === 'GET' ? undefined : { role: 'viewer' })).status).toBe(403);
    }
  });

  it('refuses an address in use, a made-up role and an unknown region', async () => {
    await invited('ada', 'viewer');
    const invite = (body: Record<string, unknown>) =>
      admin.send('POST', '/users/invites', { email: email('baru'), name: 'Baru', role: 'viewer', regionIds: [], ...body });
    expect(await invite({ email: ` ADA@${DOMAIN} ` })).toMatchObject({ status: 409, body: { details: { code: 'EMAIL_TAKEN' } } });
    expect((await invite({ role: 'public' })).status).toBe(400);
    expect((await invite({ email: 'bukan email' })).status).toBe(400);
    expect((await invite({ regionIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(400);
    expect((await admin.send('GET', '/users/invites')).body.data).toEqual([]);
  });

  it('lists, renews and cancels open invitations', async () => {
    const first = await admin.send('POST', '/users/invites', { email: email('tunda'), name: 'Tunda', role: 'operator', regionIds: [regions.surabaya] });
    const open = async () => (await admin.send('GET', '/users/invites')).body.data as unknown as OpenInvite[];
    const [invite] = await open();
    expect(invite).toMatchObject({ email: email('tunda'), invitedBy: 'Admin Utama', expired: false, regions: [{ name: 'Kota Surabaya' }] });

    const renewed = await admin.send('POST', `/users/invites/${invite.id}/renew`);
    const check = (link: unknown) => new Browser(app.baseUrl).send('POST', '/auth/invite', { token: tokenIn(String(link)) });
    expect((await check(first.body.data?.link)).status).toBe(410);
    expect((await check(renewed.body.data?.link)).status).toBe(200);
    const [current] = await open();
    expect(current.regions).toMatchObject([{ name: 'Kota Surabaya' }]);
    expect((await admin.send('DELETE', `/users/invites/${current.id}`)).status).toBe(204);
    expect((await check(renewed.body.data?.link)).status).toBe(410);
    expect((await admin.send('DELETE', `/users/invites/${current.id}`)).status).toBe(404);
  });

  it('changes roles and regions with immediate effect', async () => {
    const { browser, id } = await invited('operator', 'operator', [regions.jatim]);
    expect((await admin.send('PUT', `/users/${id}/regions`, { regionIds: [regions.jabar] })).body.data).toMatchObject({ regions: [{ name: 'Jawa Barat' }] });
    expect((await browser.send('GET', '/me')).body.data).toMatchObject({ scope: { regions: [{ name: 'Jawa Barat' }] } });
    expect((await admin.send('PUT', `/users/${id}/regions`, { regionIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(400);
    expect((await browser.send('GET', '/me')).body.data).toMatchObject({ scope: { unrestricted: false } });

    expect((await browser.send('GET', '/uploads')).status).toBe(200);
    expect((await admin.send('PATCH', `/users/${id}`, { role: 'viewer', name: 'Nama Baru' })).body.data).toMatchObject({ role: 'viewer', name: 'Nama Baru' });
    expect((await browser.send('GET', '/uploads')).status).toBe(403);
    expect((await admin.send('PATCH', `/users/${id}`, {})).status).toBe(400);
    expect((await admin.send('PATCH', '/users/00000000-0000-4000-8000-000000000000', { role: 'viewer' })).status).toBe(404);
  });

  it('disables an account at once, with its links and the invitations it sent', async () => {
    const { browser, id } = await invited('admin2', 'admin');
    const pending = await browser.send('POST', '/users/invites', { email: email('tamu'), name: 'Tamu', role: 'admin', regionIds: [] });
    expect((await admin.send('PATCH', `/users/${id}`, { disabled: true })).body.data).toMatchObject({ disabled: true, activeSessions: 0 });
    expect((await browser.send('GET', '/me')).status).toBe(401);
    expect((await browser.refresh()).body.data).toBeNull();
    expect((await new Browser(app.baseUrl).send('POST', '/auth/invite', { token: tokenIn(String(pending.body.data?.link)) })).status).toBe(410);
    expect((await admin.send('POST', `/users/${id}/reset-password`)).status).toBe(409);

    await admin.send('PATCH', `/users/${id}`, { disabled: false });
    expect((await new Browser(app.baseUrl).login(email('admin2'), PASSWORD)).status).toBe(200);
  });

  it('moves an account to a new address, and tells both', async () => {
    const { id, browser } = await invited('pindah', 'viewer');
    const reset = await admin.send('POST', `/users/${id}/reset-password`);
    expect((await admin.send('PATCH', `/users/${id}`, { email: email('admin') })).body.details?.code).toBe('EMAIL_TAKEN');
    expect((await admin.send('PATCH', `/users/${id}`, { email: ` ${email('baru').toUpperCase()} ` })).body.data).toMatchObject({ email: email('baru') });
    expect((await browser.send('GET', '/me')).status).toBe(200);
    expect((await new Browser(app.baseUrl).login(email('pindah'))).status).toBe(401);
    expect((await new Browser(app.baseUrl).login(email('baru'))).status).toBe(200);
    const token = tokenIn(String(reset.body.data?.link));
    expect((await new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token, password: NEW_PASSWORD })).status).toBe(410);
  });

  it('tells all other administrators when somebody changes one of them', async () => {
    const [rekan, eve, budi] = [await invited('rekan', 'admin'), await invited('eve', 'admin'), await invited('budi', 'operator')];
    const inbox = async (person: { browser: Browser }) =>
      ((await person.browser.send('GET', '/notifications')).body.data as unknown as Array<{ kind: string; title: string; body: string }>).filter((item) => item.kind === 'admin_account').map((item) => item.body.split(' Dilakukan')[0]);
    await admin.send('PATCH', `/users/${eve.id}`, { email: email('eve2') });
    await admin.send('POST', `/users/${eve.id}/reset-password`);
    await admin.send('POST', `/users/${eve.id}/reset-two-factor`);
    await admin.send('PATCH', `/users/${budi.id}`, { name: 'Budi Santoso' });
    await admin.send('POST', `/users/${budi.id}/reset-password`);
    await admin.send('PATCH', `/users/${budi.id}`, { role: 'admin' });
    const heard = [
      'Budi Santoso (budi@users.invalid) menjadi admin.', 'Autentikasi dua langkahnya dihapus.', 'Tautan untuk mengatur ulang kata sandinya dibuat.',
      `Alamat emailnya diubah dari ${email('eve')} menjadi ${email('eve2')}.`, `eve (${email('eve')}) diundang menjadi admin.`,
    ];
    expect((await inbox(rekan)).sort()).toEqual([...heard].sort());
    // Without her second factor she had to sign in again, with the address that somebody gave her.
    await eve.browser.login(email('eve2'));
    expect((await inbox(eve)).sort()).toEqual(heard.slice(0, 4).sort());
    expect(await inbox({ browser: admin })).toEqual([]);

    // Being the only one is what would let somebody approve their own file.
    const before = (await inbox(rekan)).length;
    await admin.send('PATCH', `/users/${eve.id}`, { disabled: true });
    await admin.send('PATCH', `/users/${eve.id}`, { disabled: false });
    await admin.send('PATCH', `/users/${budi.id}`, { role: 'operator' });
    await admin.send('PATCH', `/users/${budi.id}`, { disabled: true });
    expect((await inbox(rekan)).slice(0, -before)).toEqual([
      `Budi Santoso (${email('budi')}) bukan admin lagi.`, `eve (${email('eve2')}) aktif kembali sebagai admin.`, `Akun eve (${email('eve2')}) dinonaktifkan.`,
    ]);
  });

  it('takes back the links of someone who is no longer an administrator', async () => {
    const eve = await invited('eve', 'admin');
    const link = async (path: string, body?: unknown) => tokenIn(String((await eve.browser.send('POST', path, body)).body.data?.link));
    const invite = await link('/users/invites', { email: email('pintu'), name: 'Pintu Belakang', role: 'admin', regionIds: [] });
    const reset = await link(`/users/${adminId}/reset-password`);
    await admin.send('PATCH', `/users/${eve.id}`, { role: 'viewer' });
    const visitor = new Browser(app.baseUrl);
    expect((await visitor.send('POST', '/auth/accept-invite', { token: invite, name: 'Pintu Belakang', password: PASSWORD })).status).toBe(410);
    expect((await visitor.send('POST', '/auth/reset-password', { token: reset, password: NEW_PASSWORD })).status).toBe(410);
    expect((await admin.send('GET', '/users/invites')).body.data).toEqual([]);
  });

  it('accepts one of two invitations made for an address at the same moment', async () => {
    const invite = () => admin.send('POST', '/users/invites', { email: email('serentak'), name: 'Serentak', role: 'viewer', regionIds: [] });
    expect((await Promise.all([invite(), invite(), invite()])).map((answer) => answer.status)).toEqual([200, 200, 200]);
    expect((await admin.send('GET', '/users/invites')).body.data).toHaveLength(1);
  });

  it('never leaves the system without an administrator', async () => {
    expect(await admin.send('PATCH', `/users/${adminId}`, { role: 'viewer' })).toMatchObject({ status: 409, body: { details: { code: 'OWN_ACCOUNT' } } });
    expect((await admin.send('PATCH', `/users/${adminId}`, { disabled: true })).status).toBe(409);
    expect((await admin.send('PATCH', `/users/${adminId}`, { name: 'Nama Lain' })).status).toBe(200);

    // Two administrators demoting each other at the same moment.
    await getPgPool().query('UPDATE users SET disabled_at = NOW() WHERE role = $1 AND email NOT LIKE $2', ['admin', `%@${DOMAIN}`]);
    const { browser, id } = await invited('admin2', 'admin');
    const answers = await Promise.all([
      admin.send('PATCH', `/users/${id}`, { role: 'viewer' }),
      browser.send('PATCH', `/users/${adminId}`, { role: 'viewer' }),
    ]);
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1);
    expect((await getPgPool().query("SELECT 1 FROM users WHERE role = 'admin' AND disabled_at IS NULL")).rowCount).toBe(1);
  });

  it('resets passwords and ends sessions for people who ask', async () => {
    const { browser, id } = await invited('lupa', 'viewer');
    expect((await admin.send('POST', `/users/${id}/end-sessions`)).body.data).toEqual({ ended: 1 });
    expect((await browser.send('GET', '/me')).status).toBe(401);
    const reset = await admin.send('POST', `/users/${id}/reset-password`);
    expect(reset.body.data?.sent).toBe(false);
    await new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token: tokenIn(String(reset.body.data?.link)), password: NEW_PASSWORD });
    expect((await new Browser(app.baseUrl).login(email('lupa'), NEW_PASSWORD)).status).toBe(200);
  });

  it('records who changed what, by name and without links', async () => {
    const { id } = await invited('diaudit', 'operator', [regions.jatim]);
    await admin.send('PATCH', `/users/${id}`, { role: 'viewer' });
    // Part of a word finds them, in any case; and signing in is one entry, not two.
    const { body } = await admin.send('GET', `/audit-logs?userId=${adminId}&resource=USER`);
    await new Browser(app.baseUrl).login(email('admin'));
    const signIns = (await admin.send('GET', `/audit-logs?userId=${adminId}&event=login`)).body.data as unknown as Array<{ event: string }>;
    expect(signIns.map((entry) => entry.event)).toEqual(['auth.login']);
    const generic = (await admin.send('GET', `/audit-logs?userId=${adminId}&event=post.users`)).body.data as unknown as Array<{ event: string }>;
    expect(generic.map((entry) => entry.event)).toContain('post.users.invites');
    const visitor = new Browser(app.baseUrl);
    await visitor.login(email('admin'));
    await visitor.send('POST', '/auth/logout');
    await vi.waitFor(async () => expect((await admin.send('GET', `/audit-logs?userId=${adminId}&event=logout`)).body.data).toHaveLength(1));
    const entries = body.data as unknown as { event: string; user_name: string; details: unknown }[];
    expect(entries.map((entry) => entry.event)).toEqual(['user.update', 'user.invite', 'auth.invite_accepted']);
    expect(entries[0]).toMatchObject({
      user_name: 'Admin Utama', details: { before: { role: 'operator' }, after: { role: 'viewer' } },
    });
    expect(JSON.stringify(entries)).not.toContain('token');
  });

  it('sends the links through a mail server when there is one, and then keeps them to itself', async () => {
    const received: string[] = [];
    const smtp = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData(stream, _session, done) {
        let message = '';
        stream.on('data', (chunk: Buffer) => (message += chunk.toString()));
        stream.on('end', () => {
          received.push(message);
          done();
        });
      },
    });
    await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
    vi.stubEnv('SMTP_HOST', '127.0.0.1');
    vi.stubEnv('SMTP_PORT', String((smtp.server.address() as AddressInfo).port));
    vi.stubEnv('EMAIL_FROM', 'petakeu@contoh.go.id');
    vi.stubEnv('APP_PUBLIC_URL', 'https://petakeu.contoh.go.id/');
    try {
      const answer = await admin.send('POST', '/users/invites', { email: email('surat'), name: 'Penerima <Surat>', role: 'viewer', regionIds: [] });
      expect(answer.body.data).toEqual({ sent: true });
      expect(received).toHaveLength(1);
      expect(received[0]).toMatch(/^To: surat@users\.invalid\r?$/m);
      expect(received[0].replace(/=\r?\n/g, '')).toMatch(/https:\/\/petakeu\.contoh\.go\.id\/accept-invite#token=3D[\w-]+|https:\/\/petakeu\.contoh\.go\.id\/accept-invite#token=[\w-]+/);
      expect(received[0]).toContain('&lt;Surat&gt;');
    } finally {
      vi.stubEnv('SMTP_HOST', '');
      await new Promise<void>((resolve) => smtp.close(() => resolve()));
    }
    // A mail server that is away must not cost the administrator the invitation.
    vi.stubEnv('SMTP_HOST', '127.0.0.1');
    vi.stubEnv('SMTP_PORT', '1');
    const fallback = await admin.send('POST', '/users/invites', { email: email('surat'), name: 'Penerima', role: 'viewer', regionIds: [] });
    expect(fallback.body.data).toMatchObject({ sent: false, link: expect.stringContaining('/accept-invite#token=') });
    vi.stubEnv('SMTP_HOST', '');
  });
});
