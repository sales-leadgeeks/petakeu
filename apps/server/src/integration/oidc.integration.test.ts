import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { adminLink } from '../cli/create-admin';
import { getPgPool } from '../db/postgres';
import { createApp } from '../server';
import { requestPasswordReset } from '../services/account-service';
import { setMailTransportForTests } from '../services/mailer';
import { Browser, PASSWORD, acceptLink, tokenIn } from '../test-utils/browser';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure } from '../test-utils/integration';
import { OIDC_CLIENT, startOidcProvider } from '../test-utils/oidc-provider';
import { totpCode, totpStep } from '../utils/totp';

import type { SendMailOptions } from 'nodemailer';
import type { Answer } from '../test-utils/browser';
import type { AppServer, IntegrationGate } from '../test-utils/integration';
import type { ProviderPerson, TestProvider } from '../test-utils/oidc-provider';

const DOMAIN = 'oidc.invalid';
const WEB = 'http://web.invalid';

let app: AppServer;
let provider: TestProvider;
let mails: SendMailOptions[] = [];
const people = new Map<string, ProviderPerson>();

const ani = (more: Partial<ProviderPerson> = {}): ProviderPerson => ({ email: `ani@${DOMAIN}`, email_verified: true, name: 'Ani Rahayu', ...more });

/** Follows the provider's pages as a browser does, up to the return to the web app. */
async function visitProvider(url: string, form: Record<string, string>): Promise<string> {
  const cookies = new Map<string, string>();
  let next = url;
  let body: URLSearchParams | undefined;
  for (let hop = 0; hop < 10; hop += 1) {
    const response = await fetch(next, {
      redirect: 'manual', method: body ? 'POST' : 'GET', body,
      headers: { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') },
    });
    body = undefined;
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    }
    const location = response.headers.get('location');
    if (!location) {
      // The provider's sign-in page.
      if (response.status !== 200) throw new Error(`Provider answered ${response.status}: ${await response.text()}`);
      body = new URLSearchParams(form);
      continue;
    }
    next = new URL(location, next).href;
    if (next.startsWith(WEB)) return next;
  }
  throw new Error('Too many redirects');
}

/** Keeps the short-lived cookie of a provider sign-in, next to those `Browser` keeps. */
class SsoBrowser extends Browser {
  flow = '';

  async start(): Promise<string> {
    const answer = await this.send('POST', '/auth/oidc/start', undefined, '');
    expect(answer.status).toBe(200);
    this.flow = answer.headers.getSetCookie().find((cookie) => cookie.startsWith('petakeu_sso='))!.split(';')[0];
    return String(answer.body.data?.url);
  }

  async finish(query: string): Promise<Answer> {
    const kept = this.cookie;
    this.cookie = [kept, this.flow].filter(Boolean).join('; ');
    const answer = await this.send('POST', '/auth/oidc/finish', { query }, '');
    if (this.cookie.includes('petakeu_sso=')) this.cookie = kept;
    return answer;
  }

  async signIn(person: string): Promise<Answer> {
    return this.finish(new URL(await visitProvider(await this.start(), { akun: person })).search);
  }
}

const signIn = async (person: string) => {
  const browser = new SsoBrowser(app.baseUrl);
  return { browser, answer: await browser.signIn(person) };
};

async function accountOf(email: string) {
  const { rows } = await getPgPool().query<{ id: string; role: string; codes: string[] }>(
    `SELECT u.id::text AS id, u.role,
            ARRAY(SELECT r.code_bps FROM user_region_scopes s JOIN regions r ON r.id = s.region_id WHERE s.user_sub = u.id::text ORDER BY 1) AS codes
       FROM users u WHERE u.email = $1`, [email]);
  return rows[0];
}

const auditEvents = async (userId: string) =>
  (await getPgPool().query<{ event: string }>('SELECT event FROM audit_logs WHERE resource_id = $1 ORDER BY timestamp, id', [userId])).rows.map((row) => row.event);

async function cleanUp() {
  const pool = getPgPool();
  await pool.query('DELETE FROM user_region_scopes WHERE user_sub IN (SELECT id::text FROM users WHERE email LIKE $1)', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM user_invites WHERE email LIKE $1', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM login_attempts');
}

describe('sign-in through an identity provider', { timeout: 30_000 }, () => {
  let gate: IntegrationGate = { available: false };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('APP_PUBLIC_URL', WEB);
    provider = await startOidcProvider([`${WEB}/login/sso`], people);
    setMailTransportForTests({ sendMail: async (mail) => void mails.push(mail) });
    app = await listenApp(await createApp());
  });

  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    for (const name of ['OIDC_ROLE_CLAIM', 'OIDC_ROLE_MAP', 'OIDC_REGION_CLAIM', 'OIDC_ALLOW_PASSWORDS', 'REQUIRE_ADMIN_TWO_FACTOR']) vi.stubEnv(name, '');
    vi.stubEnv('OIDC_DEFAULT_ROLE', 'viewer');
    vi.stubEnv('OIDC_ISSUER_URL', provider.issuer);
    vi.stubEnv('OIDC_CLIENT_ID', OIDC_CLIENT.id);
    vi.stubEnv('OIDC_CLIENT_SECRET', OIDC_CLIENT.secret);
    vi.stubEnv('OIDC_ALLOWED_DOMAINS', DOMAIN);
    vi.stubEnv('OIDC_LABEL', 'SSO Pemprov');
    mails = [];
    people.clear();
    people.set('ani', ani());
    await cleanUp();
  });

  afterAll(async () => {
    setMailTransportForTests(undefined);
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    await provider?.close();
    if (gate.available) await cleanUp();
    await closeIntegrationClients();
  });

  it('creates an account with the lowest role once, and knows the person afterwards', async () => {
    expect((await new Browser(app.baseUrl).send('GET', '/auth/options')).body.data).toMatchObject({ sso: { label: 'SSO Pemprov', decidesAccess: false } });
    const { browser, answer } = await signIn('ani');
    expect(answer).toMatchObject({ status: 200, body: { data: { user: { email: `ani@${DOMAIN}`, name: 'Ani Rahayu', role: 'viewer' } } } });
    expect((await browser.send('GET', '/me')).status).toBe(200);
    expect((await browser.refresh()).body.data?.accessToken).toBeTruthy();
    const account = await accountOf(`ani@${DOMAIN}`);
    expect(await auditEvents(account.id)).toEqual(['auth.sso_account_created', 'auth.login']);

    // The address may change at the provider; the person stays the same.
    people.set('ani', ani({ email: `ani.rahayu@${DOMAIN}` }));
    expect((await signIn('ani')).answer.body.data?.user).toMatchObject({ id: account.id });
    // No password was ever set, so none can be guessed or reset.
    expect((await new Browser(app.baseUrl).login(`ani@${DOMAIN}`)).status).toBe(401);
  });

  it('lets nobody in just for belonging to the agency, unless told to', async () => {
    vi.stubEnv('OIDC_DEFAULT_ROLE', '');
    expect((await signIn('ani')).answer).toMatchObject({ status: 403, body: { details: { code: 'SSO_NO_ROLE' } } });
    expect((await getPgPool().query('SELECT 1 FROM users WHERE email = $1', [`ani@${DOMAIN}`])).rowCount).toBe(0);
    // Somebody who was invited comes in with what the invitation says.
    await adminLink(`ani@${DOMAIN}`, 'Ani');
    expect((await signIn('ani')).answer.status).toBe(200);
  });

  it('asks the provider with PKCE, state and nonce, and accepts only the matching answer once', async () => {
    const browser = new SsoBrowser(app.baseUrl);
    const url = new URL(await browser.start());
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code', code_challenge_method: 'S256', redirect_uri: `${WEB}/login/sso`,
      state: expect.stringMatching(/.{20,}/), nonce: expect.stringMatching(/.{20,}/), code_challenge: expect.stringMatching(/.{40,}/),
    });
    const { search } = new URL(await visitProvider(url.href, { akun: 'ani' }));

    // Somebody else's answer, planted in this browser, or this answer in another browser.
    const other = new SsoBrowser(app.baseUrl);
    await other.start();
    expect((await other.finish(search)).status).toBe(502);
    expect((await new SsoBrowser(app.baseUrl).finish(search))).toMatchObject({ status: 401, body: { details: { code: 'SSO_EXPIRED' } } });
    expect((await browser.finish(search.replace(/state=[^&]+/, 'state=lain'))).status).toBe(502);
    expect((await browser.finish(search)).status).toBe(200);
    expect((await browser.finish(search)).status).toBe(502);
  });

  it('says so when people cancel, or when the provider cannot be reached', async () => {
    const browser = new SsoBrowser(app.baseUrl);
    const back = await visitProvider(await browser.start(), { batal: '1' });
    expect(await browser.finish(new URL(back).search)).toMatchObject({ status: 403, body: { details: { code: 'SSO_DENIED' } } });
    vi.stubEnv('OIDC_ISSUER_URL', 'http://127.0.0.1:9');
    expect((await browser.send('POST', '/auth/oidc/start', undefined, '')).status).toBe(502);
    vi.stubEnv('OIDC_ISSUER_URL', '');
    expect((await browser.send('POST', '/auth/oidc/start', undefined, '')).status).toBe(404);
  });

  it.each([
    ['an address nobody checked', { email_verified: false }, 'SSO_NO_EMAIL'],
    ['no address', { email: undefined }, 'SSO_NO_EMAIL'],
    ['another domain', { email: 'ani@lain.invalid' }, 'SSO_DOMAIN'],
  ])('refuses %s', async (_case, claims, code) => {
    people.set('ani', ani(claims));
    expect((await signIn('ani')).answer).toMatchObject({ status: 403, body: { details: { code } } });
    expect(await accountOf(`ani@${DOMAIN}`)).toBeUndefined();
  });

  it('connects an existing account, tells its owner, and does not hand it to the next owner of the address', async () => {
    const { id, browser } = await acceptLink(app.baseUrl, (await adminLink(`ani@${DOMAIN}`, 'Ani')).link, 'Ani Lama');
    const { answer } = await signIn('ani');
    expect(answer.body.data?.user).toMatchObject({ id, name: 'Ani Lama', role: 'admin' });
    await vi.waitFor(() => expect(mails.some((mail) => String(mail.subject).includes('terhubung'))).toBe(true));
    expect((await browser.login(`ani@${DOMAIN}`)).body.details?.code).toBe('SSO_ONLY');

    people.set('ani-baru', ani({ name: 'Ani Lain' }));
    expect((await signIn('ani-baru')).answer).toMatchObject({ status: 403, body: { details: { code: 'SSO_OTHER_PERSON' } } });
  });

  it('answers an open invitation with its role and regions', async () => {
    const { browser: admin } = await acceptLink(app.baseUrl, (await adminLink(`admin@${DOMAIN}`, 'Admin')).link, 'Admin');
    const { rows } = await getPgPool().query<{ id: string }>("SELECT id::text AS id FROM regions WHERE code_bps = '3273'");
    await admin.send('POST', '/users/invites', { email: `ani@${DOMAIN}`, name: 'Ani', role: 'operator', regionIds: [rows[0].id] });
    // Where the provider decides roles, an invitation cannot stand in for one.
    vi.stubEnv('OIDC_ROLE_CLAIM', 'groups');
    vi.stubEnv('OIDC_ROLE_MAP', '{"petakeu-op":"operator"}');
    vi.stubEnv('OIDC_DEFAULT_ROLE', '');
    expect((await signIn('ani')).answer).toMatchObject({ status: 403, body: { details: { code: 'SSO_NO_ROLE' } } });
    vi.stubEnv('OIDC_ROLE_CLAIM', '');
    vi.stubEnv('OIDC_ROLE_MAP', '');
    expect((await signIn('ani')).answer.body.data?.user).toMatchObject({ role: 'operator' });
    expect((await accountOf(`ani@${DOMAIN}`)).codes).toEqual(['3273']);
    expect((await admin.send('GET', '/users/invites')).body.data).toEqual([]);
  });

  it('takes role and regions from the provider at every sign-in when told to', async () => {
    vi.stubEnv('OIDC_ROLE_CLAIM', 'groups');
    vi.stubEnv('OIDC_ROLE_MAP', '{"petakeu-op":"operator","petakeu-admin":"admin"}');
    vi.stubEnv('OIDC_REGION_CLAIM', 'wilayah');
    vi.stubEnv('OIDC_DEFAULT_ROLE', 'none');
    const email = `ani@${DOMAIN}`;
    people.set('ani', ani({ groups: ['petakeu-op', 'staf'], wilayah: ['32.73', '35'] }));
    const { browser } = await signIn('ani');
    expect(await accountOf(email)).toMatchObject({ role: 'operator', codes: ['3273', '35'] });

    // Unknown or missing regions must not turn into "all regions".
    for (const wilayah of [undefined, ['0000']]) {
      people.set('ani', ani({ groups: ['petakeu-op'], wilayah }));
      expect((await signIn('ani')).answer).toMatchObject({ status: 403, body: { details: { code: 'SSO_NO_REGION' } } });
    }
    expect((await accountOf(email)).codes).toEqual(['3273', '35']);

    people.set('ani', ani({ groups: ['petakeu-admin'] }));
    expect((await signIn('ani')).answer.status).toBe(200);
    expect((await accountOf(email)).role).toBe('admin');
    expect((await browser.send('GET', '/users')).status).toBe(200);

    // Somebody else has to be left to run Petakeu.
    await acceptLink(app.baseUrl, (await adminLink(`kedua@${DOMAIN}`, 'Kedua')).link, 'Kedua');
    people.set('ani', ani({ groups: ['staf'], wilayah: '*' }));
    expect((await signIn('ani')).answer).toMatchObject({ status: 403, body: { details: { code: 'SSO_NO_ROLE' } } });
  });

  it('never takes the last administrator away', async () => {
    const pool = getPgPool();
    const { id } = await acceptLink(app.baseUrl, (await adminLink(`ani@${DOMAIN}`, 'Ani')).link, 'Ani');
    vi.stubEnv('OIDC_ROLE_CLAIM', 'groups');
    vi.stubEnv('OIDC_ROLE_MAP', '{"petakeu-admin":"admin"}');
    const others = await pool.query<{ id: string }>("UPDATE users SET disabled_at = NOW() WHERE role = 'admin' AND disabled_at IS NULL AND id <> $1 RETURNING id", [id]);
    try {
      // Neither with a lower role nor with none at all.
      for (const role of ['viewer', '']) {
        vi.stubEnv('OIDC_DEFAULT_ROLE', role);
        expect((await signIn('ani')).answer.body.data?.user).toMatchObject({ role: 'admin' });
      }
      expect(await auditEvents(id)).toContain('auth.sso_access_changed');
      await acceptLink(app.baseUrl, (await adminLink(`kedua@${DOMAIN}`, 'Kedua')).link, 'Kedua');
      expect((await signIn('ani')).answer).toMatchObject({ status: 403, body: { details: { code: 'SSO_NO_ROLE' } } });
      expect((await accountOf(`ani@${DOMAIN}`)).role).toBe('admin');
      vi.stubEnv('OIDC_DEFAULT_ROLE', 'viewer');
      expect((await signIn('ani')).answer.body.data?.user).toMatchObject({ role: 'viewer' });
    } finally {
      await pool.query('UPDATE users SET disabled_at = NULL WHERE id = ANY($1::uuid[])', [others.rows.map((row) => row.id)]);
    }
  });

  it('keeps disabled people out', async () => {
    await signIn('ani');
    await getPgPool().query('UPDATE users SET disabled_at = NOW() WHERE email = $1', [`ani@${DOMAIN}`]);
    expect((await signIn('ani')).answer).toMatchObject({ status: 403, body: { details: { code: 'ACCOUNT_DISABLED' } } });
  });

  it('asks administrators for a second factor unless the provider has', async () => {
    const { id } = await acceptLink(app.baseUrl, (await adminLink(`ani@${DOMAIN}`, 'Ani')).link, 'Ani');
    vi.stubEnv('REQUIRE_ADMIN_TWO_FACTOR', 'true');
    const { browser, answer } = await signIn('ani');
    const { challenge, setup } = answer.body.data?.twoFactor as { challenge: string; setup: { secret: string } };
    expect((await browser.send('POST', '/auth/second-factor', { challenge, code: totpCode(setup.secret, totpStep()) }, '')).status).toBe(200);
    // The limit on the length of the session survives the second step.
    const limit = () => getPgPool().query<{ hours: number }>(
      'SELECT ROUND(EXTRACT(EPOCH FROM ends_at - created_at) / 3600)::int AS hours FROM user_sessions WHERE user_id = $1 AND ends_at IS NOT NULL ORDER BY created_at DESC LIMIT 1', [id]);
    expect((await limit()).rows[0].hours).toBe(12);

    people.set('ani', ani({ mfa: true }));
    const direct = await signIn('ani');
    expect(direct.answer.body.data?.accessToken).toBeTruthy();
    expect((await direct.browser.send('GET', '/users')).status).toBe(200);
  });

  it('ends after the configured hours, however busy', async () => {
    const { browser } = await signIn('ani');
    const { rows } = await getPgPool().query<{ left: number }>(
      `UPDATE user_sessions s SET created_at = s.created_at - INTERVAL '11 hours', ends_at = s.ends_at - INTERVAL '11 hours'
         FROM users u WHERE u.id = s.user_id AND u.email = $1 RETURNING EXTRACT(EPOCH FROM s.ends_at - NOW()) / 60 AS left`, [`ani@${DOMAIN}`]);
    expect(Number(rows[0].left)).toBeCloseTo(60, 0);
    const renewed = await browser.refresh();
    const expires = Date.parse(/petakeu_refresh=.*Expires=([^;]+)/.exec(renewed.headers.getSetCookie().join('\n'))?.[1] ?? '');
    expect((expires - Date.now()) / 60_000).toBeCloseTo(60, 0);
    await getPgPool().query("UPDATE user_sessions s SET ends_at = NOW(), expires_at = NOW() FROM users u WHERE u.id = s.user_id AND u.email = $1", [`ani@${DOMAIN}`]);
    expect((await browser.refresh()).body.data).toBeNull();
  });

  it('is the only way for whoever has come through it, so that the provider decides', async () => {
    const { browser } = await acceptLink(app.baseUrl, (await adminLink(`ani@${DOMAIN}`, 'Ani')).link, 'Ani');
    const { browser: connected } = await signIn('ani');
    // Sessions that began with the password end, and nothing starts one without the provider.
    expect((await browser.send('GET', '/me')).status).toBe(401);
    expect((await connected.send('GET', '/me')).body.data).toMatchObject({ signInThrough: 'SSO Pemprov' });
    expect((await connected.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'trombon senja lumut' })).body.details?.code).toBe('SSO_ONLY');
    expect((await connected.send('GET', '/users')).body.data).toEqual(expect.arrayContaining([expect.objectContaining({ email: `ani@${DOMAIN}`, sso: true })]));
    const byPassword = (password = PASSWORD) => new Browser(app.baseUrl).login(`ani@${DOMAIN}`, password);
    expect(await byPassword()).toMatchObject({ status: 403, body: { error: 'Akun Anda terhubung dengan SSO Pemprov. Masuk lewat tombol itu', details: { code: 'SSO_ONLY' } } });
    // Only to whoever knows the password: others learn nothing about the account.
    expect((await byPassword('bukan-kata-sandinya')).status).toBe(401);
    // For an agency that wants both, and for the day on which the provider is gone for good.
    vi.stubEnv('OIDC_ALLOW_PASSWORDS', 'true');
    expect((await byPassword()).status).toBe(200);
    vi.stubEnv('OIDC_ALLOW_PASSWORDS', '');
    vi.stubEnv('OIDC_ISSUER_URL', '');
    expect((await byPassword()).status).toBe(200);
    // Or for one administrator, on the server itself.
    vi.stubEnv('OIDC_ISSUER_URL', provider.issuer);
    expect((await byPassword()).status).toBe(403);
    const { link, disconnected } = await adminLink(`ani@${DOMAIN}`, 'Ani');
    expect(disconnected).toBe(true);
    await new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token: tokenIn(link), password: 'trombon senja lumut' });
    expect((await byPassword('trombon senja lumut')).status).toBe(200);
  });

  it('ends a sign-in with a password that still waits for its code', async () => {
    const { browser, id } = await acceptLink(app.baseUrl, (await adminLink(`ani@${DOMAIN}`, 'Ani')).link, 'Ani');
    const setup = (await browser.send('POST', '/auth/two-factor/setup', { password: PASSWORD })).body.data as unknown as { secret: string; token: string };
    expect((await browser.send('POST', '/auth/two-factor/enable', { token: setup.token, code: totpCode(setup.secret, totpStep()) })).status).toBe(200);
    const waiting = new Browser(app.baseUrl);
    const { challenge } = (await waiting.login(`ani@${DOMAIN}`)).body.data?.twoFactor as { challenge: string };
    const { rows } = await getPgPool().query<{ step: string }>('UPDATE users SET totp_last_step = 0 WHERE id = $1 RETURNING totp_last_step AS step', [id]);
    expect(rows).toHaveLength(1);
    await signIn('ani');
    expect(await waiting.send('POST', '/auth/second-factor', { challenge, code: totpCode(setup.secret, totpStep()) }, '')).toMatchObject({ status: 401, body: { details: { code: 'CHALLENGE_ENDED' } } });
  });

  it('offers no password link to whoever does not need one', async () => {
    const { browser: admin } = await acceptLink(app.baseUrl, (await adminLink(`admin@${DOMAIN}`, 'Admin')).link, 'Admin');
    await acceptLink(app.baseUrl, (await adminLink(`ani@${DOMAIN}`, 'Ani')).link, 'Ani');
    await signIn('ani');
    const { rows } = await getPgPool().query<{ id: string }>('SELECT id::text FROM users WHERE email = $1', [`ani@${DOMAIN}`]);
    expect(await admin.send('POST', `/users/${rows[0].id}/reset-password`)).toMatchObject({ status: 409, body: { details: { code: 'SSO_ONLY' } } });
    expect((await admin.send('GET', '/auth/options')).body.data).toMatchObject({ sso: { passwords: false } });
    mails = [];
    vi.stubEnv('SMTP_HOST', 'smtp.invalid');
    // Asked again and again, by whoever knows the address: one mail.
    for (let turn = 0; turn < 3; turn += 1) await requestPasswordReset(`ani@${DOMAIN}`, {});
    vi.stubEnv('SMTP_HOST', '');
    expect(mails.map((mail) => [mail.subject, /SSO Pemprov/.test(String(mail.text)), /reset-password/.test(String(mail.text))])).toEqual([[expect.stringContaining('Cara masuk ke Petakeu'), true, false]]);
  });
});
