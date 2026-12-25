import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { adminLink } from '../cli/create-admin';
import { allowedOrigins } from '../config/origins';
import { getPgPool } from '../db/postgres';
import { requestPasswordReset } from '../services/account-service';
import { setMailTransportForTests } from '../services/mailer';
import { purgeExpiredCredentials } from '../services/session-service';
import { createApp } from '../server';
import { Browser, PASSWORD, acceptLink, tokenIn } from '../test-utils/browser';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure } from '../test-utils/integration';
import { hashSecret } from '../utils/secure-token';

import type { SendMailOptions } from 'nodemailer';
import type { AppServer, IntegrationGate } from '../test-utils/integration';

const DOMAIN = 'accounts.invalid';
const NEW_PASSWORD = 'trombon senja lumut';

let app: AppServer;
let mails: SendMailOptions[] = [];
let counter = 0;

const mailLink = (mail: SendMailOptions | undefined) => String(mail?.text).match(/https?:\/\/\S+/)?.[0] ?? '';

/** An account made the way people make them: by accepting an invitation. */
async function member() {
  counter += 1;
  const email = `orang${counter}@${DOMAIN}`;
  const { browser, id } = await acceptLink(app.baseUrl, (await adminLink(email, 'Nama Undangan')).link, 'Siti Rahma');
  return { email, browser, id };
}

const accountRow = async (id: string) => (await getPgPool().query<{ email: string }>('SELECT email FROM users WHERE id = $1', [id])).rows[0];

async function cleanUp() {
  const pool = getPgPool();
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM user_invites WHERE email LIKE $1', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM login_attempts');
}

// Password checks are slow on purpose, and the lockout tests need many of them.
describe('accounts and sessions', { timeout: 30_000 }, () => {
  let gate: IntegrationGate = { available: false };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    setMailTransportForTests({ sendMail: async (mail) => void mails.push(mail) });
    app = await listenApp(await createApp());
  });

  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    mails = [];
    await cleanUp();
  });

  afterAll(async () => {
    setMailTransportForTests(undefined);
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) await cleanUp();
    await closeIntegrationClients();
  });

  describe('invitations', () => {
    it('shows who is invited, creates the account once, and signs in', async () => {
      const { link } = await adminLink(` Kepala@${DOMAIN} `, 'Kepala Bapenda');
      const browser = new Browser(app.baseUrl);
      const preview = await browser.send('POST', '/auth/invite', { token: tokenIn(link) });
      expect(preview.body.data).toMatchObject({ email: `kepala@${DOMAIN}`, name: 'Kepala Bapenda', role: 'admin' });

      const weak = await browser.send('POST', '/auth/accept-invite', { token: tokenIn(link), name: 'Kepala', password: 'pendek' });
      expect(weak).toMatchObject({ status: 422, body: { details: { code: 'WEAK_PASSWORD' } } });

      const accepted = await browser.send('POST', '/auth/accept-invite', { token: tokenIn(link), name: 'Kepala', password: PASSWORD });
      expect(accepted.status).toBe(201);
      expect((await browser.send('GET', '/me')).body.data).toMatchObject({ email: `kepala@${DOMAIN}`, name: 'Kepala', role: 'admin' });

      const again = await new Browser(app.baseUrl).send('POST', '/auth/accept-invite', { token: tokenIn(link), name: 'X Y', password: PASSWORD });
      expect(again).toMatchObject({ status: 410, body: { details: { code: 'LINK_INVALID' } } });
      // What a mail program leaves of a link is as good as none, and gets the same advice.
      for (const token of ['', 'terpotong', 'a%20b"<']) {
        for (const [path, more] of [['invite', {}], ['accept-invite', { name: 'Ani', password: NEW_PASSWORD }], ['reset-password', { password: NEW_PASSWORD }]] as const) {
          expect((await new Browser(app.baseUrl).send('POST', `/auth/${path}`, { token, ...more })).status, `${path} ${token}`).toBe(410);
        }
      }
    });

    it('a new invitation replaces the earlier one, and an expired one is refused', async () => {
      const email = `baru@${DOMAIN}`;
      const first = tokenIn((await adminLink(email, 'Baru')).link);
      const second = tokenIn((await adminLink(email, 'Baru')).link);
      expect((await new Browser(app.baseUrl).send('POST', '/auth/invite', { token: first })).status).toBe(410);
      expect((await new Browser(app.baseUrl).send('POST', '/auth/invite', { token: second })).status).toBe(200);
      await getPgPool().query("UPDATE user_invites SET expires_at = NOW() - INTERVAL '1 second' WHERE email = $1", [email]);
      expect((await new Browser(app.baseUrl).send('POST', '/auth/invite', { token: second })).status).toBe(410);
    });

    it('gives an existing person a reset link instead, and makes them administrator', async () => {
      const { email, id } = await member();
      await getPgPool().query("UPDATE users SET role = 'viewer', disabled_at = NOW() WHERE id = $1", [id]);
      const { link, userId } = await adminLink(email.toUpperCase(), 'Siti');
      expect(userId).toBe(id);
      expect((await new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token: tokenIn(link), password: NEW_PASSWORD })).status).toBe(204);
      expect((await new Browser(app.baseUrl).login(email, NEW_PASSWORD)).body.data).toMatchObject({ user: { role: 'admin' } });
    });
  });

  describe('signing in', () => {
    it('keeps the refresh token out of reach of scripts and of the database', async () => {
      const { email } = await member();
      const browser = new Browser(app.baseUrl);
      const answer = await browser.login(email.toUpperCase());
      expect(answer.status).toBe(200);
      expect(Object.keys(answer.body.data ?? {}).sort()).toEqual(['accessToken', 'expiresIn', 'user']);
      expect(answer.headers.get('cache-control')).toBe('no-store');
      const cookie = answer.headers.getSetCookie()[0];
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/auth/);
      const secret = browser.cookie.split('=')[1];
      const { rows } = await getPgPool().query('SELECT token_hash FROM refresh_tokens WHERE token_hash IN ($1, $2)', [secret, hashSecret(secret)]);
      expect(rows).toEqual([{ token_hash: hashSecret(secret) }]);
    });

    it('answers a wrong password and an unknown address alike', async () => {
      const { email } = await member();
      const wrong = await new Browser(app.baseUrl).login(email, 'salah sekali ini');
      const unknown = await new Browser(app.baseUrl).login(`tidakada@${DOMAIN}`, 'salah sekali ini');
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(unknown.body).toEqual(wrong.body);
    });

    it('locks an address after five wrong passwords, whether or not it has an account', async () => {
      const { email } = await member();
      for (const address of [email, `tidakada@${DOMAIN}`]) {
        const statuses = [];
        for (let i = 0; i < 6; i += 1) statuses.push((await new Browser(app.baseUrl).login(address, 'salah sekali ini')).status);
        expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
      }
      const locked = await new Browser(app.baseUrl).login(email);
      expect(locked).toMatchObject({ status: 429, body: { details: { code: 'LOGIN_LOCKED' } } });
      expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(30);

      // The wait passes; the next wrong password doubles it.
      await getPgPool().query("UPDATE login_attempts SET locked_until = NOW() - INTERVAL '1 second'");
      expect((await new Browser(app.baseUrl).login(email, 'salah sekali ini')).status).toBe(401);
      expect(Number((await new Browser(app.baseUrl).login(email)).headers.get('retry-after'))).toBeGreaterThan(90);
      await getPgPool().query("UPDATE login_attempts SET locked_until = NOW() - INTERVAL '1 second'");
      expect((await new Browser(app.baseUrl).login(email)).status).toBe(200);
      expect((await getPgPool().query('SELECT 1 FROM login_attempts WHERE email_hash = $1', [hashSecret(email)])).rowCount).toBe(0);
    });

    it('lets the owner in from a browser they used before, whatever strangers try', async () => {
      const { email, browser } = await member();
      await browser.send('POST', '/auth/logout');
      // Also on a computer that a colleague used in between.
      await browser.login((await member()).email);
      for (let i = 0; i < 6; i += 1) await new Browser(app.baseUrl).login(email, 'salah sekali ini');
      expect((await new Browser(app.baseUrl).login(email)).status).toBe(429);
      expect((await browser.login(email)).status).toBe(200);
      // The proof is for that address only, and has a limit of its own.
      const other = await member();
      const borrowed = Object.assign(new Browser(app.baseUrl), { devices: other.browser.devices });
      expect((await borrowed.login(email)).status).toBe(429);
      for (let i = 0; i < 5; i += 1) await browser.login(email, 'salah sekali ini');
      expect((await browser.login(email)).status).toBe(429);
    });

    it('gives known browsers one limit together, which ends with the password', async () => {
      const { email, browser } = await member();
      const collected = [];
      for (let i = 0; i < 3; i += 1) {
        const other = new Browser(app.baseUrl);
        await other.login(email);
        collected.push(other);
      }
      for (let i = 0; i < 5; i += 1) await collected[i % 3].login(email, 'salah sekali ini');
      expect((await collected[2].login(email)).status).toBe(429);
      // Someone who is signed in is not held up by that.
      expect((await browser.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(200);
      expect((await browser.login(email, NEW_PASSWORD)).status).toBe(200);
      // The proofs from before the change count as strangers', with one limit for all of those.
      for (let i = 0; i < 5; i += 1) await collected[i % 3].login(email, 'salah sekali ini');
      expect((await new Browser(app.baseUrl).login(email, NEW_PASSWORD)).status).toBe(429);
      expect((await browser.login(email, NEW_PASSWORD)).status).toBe(200);
    });

    it('uses cookies that no neighbouring website can plant, with https', async () => {
      const { email } = await member();
      const usual = process.env.APP_PUBLIC_URL;
      vi.stubEnv('APP_PUBLIC_URL', 'https://petakeu.contoh.go.id');
      try {
        const answer = await new Browser(app.baseUrl).login(email);
        const cookies = answer.headers.getSetCookie();
        expect(cookies).toHaveLength(2);
        for (const cookie of cookies) expect(cookie).toMatch(/^__Host-petakeu_\w+=\S+; .*Path=\/; .*HttpOnly; Secure; SameSite=Strict$/);
        const refresh = (name: string) => fetch(`${app.baseUrl}/api/auth/refresh`, {
          method: 'POST', headers: { cookie: `${name}=${/petakeu_refresh=([^;]+)/.exec(cookies.join())?.[1]}` },
        }).then((response) => response.json() as Promise<{ data: { accessToken: string } | null }>);
        expect((await refresh('petakeu_refresh')).data).toBeNull();
        expect((await refresh('__Host-petakeu_refresh')).data?.accessToken).toBeTruthy();
      } finally {
        vi.stubEnv('APP_PUBLIC_URL', usual);
      }
    });

    it('answers pages of the web app and of nobody else with credentials', async () => {
      const allowed = async (origin: string) =>
        (await fetch(`${app.baseUrl}/api/auth/options`, { headers: { origin } })).headers.get('access-control-allow-origin');
      const [web] = allowedOrigins();
      expect(await allowed(web)).toBe(web);
      expect(await allowed('https://jahat.example')).toBeNull();
      expect(await allowed('null')).toBeNull();
    });

    it('cannot be started or ended by another website', async () => {
      const { email, browser } = await member();
      const foreign = (headers: Record<string, string>) => Object.assign(new Browser(app.baseUrl, headers), { cookie: browser.cookie });
      expect(await foreign({ origin: 'https://jahat.example' }).login(email)).toMatchObject({ status: 403, body: { details: { code: 'CROSS_SITE' } } });
      expect((await foreign({ origin: 'null' }).send('POST', '/auth/logout')).status).toBe(403);
      expect((await foreign({ 'sec-fetch-site': 'cross-site' }).send('POST', '/auth/logout')).status).toBe(403);
      const form = await fetch(`${app.baseUrl}/api/auth/login`, { method: 'POST', body: new URLSearchParams({ email, password: PASSWORD }) });
      expect(form.status).toBe(415);
      expect((await foreign({ origin: app.baseUrl }).login(email)).status).toBe(200);
    });

    it('answers a request that cannot be read with 400, not 500', async () => {
      const broken = await fetch(`${app.baseUrl}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
      expect(broken.status).toBe(400);
      expect((await new Browser(app.baseUrl).login('nol\u0000@contoh.go.id')).status).toBe(400);
      expect((await (await member()).browser.send('PATCH', '/me', { name: 'Siti\u0000Rahma' })).status).toBe(400);
      expect((await (await member()).browser.send('PATCH', '/me', { name: 'Sistem' })).status).toBe(400);
    });

    it('counts parallel guesses', async () => {
      const { email } = await member();
      const answers = await Promise.all(Array.from({ length: 12 }, () => new Browser(app.baseUrl).login(email, 'salah sekali ini')));
      expect(answers.filter((answer) => answer.status === 401)).toHaveLength(5);
      expect(answers.filter((answer) => answer.status === 429)).toHaveLength(7);
    });

    it('tells a disabled person why, but only with the right password', async () => {
      const { email, id } = await member();
      await getPgPool().query('UPDATE users SET disabled_at = NOW() WHERE id = $1', [id]);
      expect(await new Browser(app.baseUrl).login(email)).toMatchObject({ status: 403, body: { details: { code: 'ACCOUNT_DISABLED' } } });
      expect((await new Browser(app.baseUrl).login(email, 'salah sekali ini')).body).toMatchObject({ details: { code: 'WRONG_CREDENTIALS' } });
    });
  });

  describe('sessions', () => {
    it('renew with a new token each time and survive a repeated request', async () => {
      const { browser } = await member();
      const first = browser.cookie;
      expect((await browser.refresh()).status).toBe(200);
      expect(browser.cookie).not.toBe(first);
      // Another tab, or a retry after a lost answer, a moment later.
      const twin = Object.assign(new Browser(app.baseUrl), { cookie: first });
      expect((await twin.refresh()).body.data).toMatchObject({ user: { name: 'Siti Rahma' } });
      expect((await browser.refresh()).body.data).toBeTruthy();
    });

    it('end for everyone when a used token comes back later', async () => {
      const { browser, id } = await member();
      const stolen = Object.assign(new Browser(app.baseUrl), { cookie: browser.cookie });
      await browser.refresh();
      await getPgPool().query(
        "UPDATE refresh_tokens SET used_at = NOW() - INTERVAL '1 minute' WHERE used_at IS NOT NULL AND session_id IN (SELECT id FROM user_sessions WHERE user_id = $1)",
        [id],
      );
      expect((await stolen.refresh()).body.data).toBeNull();
      expect((await browser.refresh()).body.data).toBeNull();
      expect((await browser.send('GET', '/me')).status).toBe(401);
      const { rows } = await getPgPool().query("SELECT 1 FROM audit_logs WHERE event = 'auth.refresh_reused' AND user_id = $1", [id]);
      expect(rows).toHaveLength(1);
    });

    it('end when two holders of one token both go on with it', async () => {
      const { browser } = await member();
      const thief = Object.assign(new Browser(app.baseUrl), { cookie: browser.cookie });
      await browser.refresh();
      expect((await thief.refresh()).body.data).toBeTruthy();
      // Each has a token of its own now. The second of them to renew gives the copy away.
      expect((await browser.refresh()).body.data).toBeTruthy();
      expect((await thief.refresh()).body.data).toBeNull();
      expect((await browser.send('GET', '/me')).status).toBe(401);
    });

    it('end as well when both holders renew at the same moment', async () => {
      const { id, browser } = await member();
      const thief = Object.assign(new Browser(app.baseUrl), { cookie: browser.cookie });
      await browser.refresh();
      await thief.refresh();
      // Holds both back until each has started, so that neither can see the other's.
      const gatekeeper = await getPgPool().connect();
      await gatekeeper.query('BEGIN');
      await gatekeeper.query('SELECT 1 FROM user_sessions WHERE user_id = $1 FOR UPDATE', [id]);
      const both = Promise.all([browser.refresh(), thief.refresh()]);
      try {
        await vi.waitFor(async () => {
          const waiting = await getPgPool().query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()");
          expect(waiting.rowCount).toBeGreaterThanOrEqual(2);
        }, 5000);
      } finally {
        await gatekeeper.query('COMMIT');
        gatekeeper.release();
      }
      expect((await both).filter((answer) => answer.body.data)).toHaveLength(1);
      expect((await browser.refresh()).body.data).toBeNull();
      expect((await thief.refresh()).body.data).toBeNull();
    });

    it('cannot come back through a password change that was under way', async () => {
      const { id, browser } = await member();
      const owner = new Browser(app.baseUrl);
      await owner.login((await accountRow(id)).email);
      const change = browser.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
      await new Promise((resolve) => setTimeout(resolve, 120));
      await owner.send('POST', '/auth/logout-all');
      expect([200, 401]).toContain((await change).status);
      const { rows } = await getPgPool().query('SELECT 1 FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      expect(rows).toHaveLength(0);
    });

    it('do not pile up when someone signs in again in the same browser', async () => {
      const { email, browser } = await member();
      await browser.login(email);
      expect((await browser.send('GET', '/auth/sessions')).body.data).toHaveLength(1);
    });

    it('answer null to visitors and to nonsense', async () => {
      expect((await new Browser(app.baseUrl).refresh()).body).toEqual({ data: null });
      expect((await Object.assign(new Browser(app.baseUrl), { cookie: 'petakeu_refresh=nonsense' }).refresh()).body).toEqual({ data: null });
    });

    it('stop at once on sign-out, even for an access token that has not expired', async () => {
      const { browser } = await member();
      const { accessToken } = browser;
      expect((await browser.send('POST', '/auth/logout')).status).toBe(204);
      expect(browser.cookie).toBe('');
      expect((await browser.send('GET', '/me', undefined, accessToken)).status).toBe(401);
    });

    it('follow a changed role and a disabled account on the next request', async () => {
      const { browser, id } = await member();
      expect((await browser.send('GET', '/audit-logs')).status).toBe(200);
      await getPgPool().query("UPDATE users SET role = 'viewer' WHERE id = $1", [id]);
      expect((await browser.send('GET', '/audit-logs')).status).toBe(403);
      await getPgPool().query('UPDATE users SET disabled_at = NOW() WHERE id = $1', [id]);
      expect((await browser.send('GET', '/me')).status).toBe(401);
      expect((await browser.refresh()).body.data).toBeNull();
    });

    it('are listed for their owner, who can end one or all', async () => {
      const { email, browser } = await member();
      const other = new Browser(app.baseUrl);
      await other.login(email);
      const list = (await browser.send('GET', '/auth/sessions')).body.data as unknown as { id: string; current: boolean }[];
      expect(list.map((session) => session.current).sort()).toEqual([false, true]);

      const stranger = (await member()).browser;
      const theirs = list.find((session) => !session.current)!;
      expect((await stranger.send('DELETE', `/auth/sessions/${theirs.id}`)).status).toBe(404);
      expect((await browser.send('DELETE', `/auth/sessions/${theirs.id}`)).status).toBe(204);
      expect((await other.send('GET', '/me')).status).toBe(401);
      expect((await browser.send('GET', '/me')).status).toBe(200);

      await other.login(email);
      expect((await browser.send('POST', '/auth/logout-all')).status).toBe(204);
      expect((await other.send('GET', '/me')).status).toBe(401);
      expect((await browser.send('GET', '/me')).status).toBe(401);
    });

    it('refuse tokens signed for something else', async () => {
      const { default: jwt } = await import('jsonwebtoken');
      const { browser } = await member();
      const claims = jwt.decode(browser.accessToken) as Record<string, unknown>;
      const sign = (changes: Record<string, unknown>, secret = process.env.AUTH_SECRET!) => jwt.sign({ ...claims, ...changes }, secret);
      expect((await browser.send('GET', '/me', undefined, sign({}))).status).toBe(200);
      expect((await browser.send('GET', '/me', undefined, sign({}, 'x'.repeat(40)))).status).toBe(401);
      expect((await browser.send('GET', '/me', undefined, sign({ aud: 'other' }))).status).toBe(401);
      expect((await browser.send('GET', '/me', undefined, sign({ iss: 'other' }))).status).toBe(401);
      expect((await browser.send('GET', '/me', undefined, sign({ exp: 1 }))).status).toBe(401);
      expect((await browser.send('GET', '/me', undefined, jwt.sign(claims, '', { algorithm: 'none' }))).status).toBe(401);
    });
  });

  describe('passwords', () => {
    it('are reset by a mailed link that works once and ends every session', async () => {
      const { email, browser } = await member();
      const visitor = new Browser(app.baseUrl);
      const known = await visitor.send('POST', '/auth/forgot-password', { email });
      const unknown = await visitor.send('POST', '/auth/forgot-password', { email: `tidakada@${DOMAIN}` });
      expect(known.status).toBe(202);
      expect(unknown.body).toEqual(known.body);
      await vi.waitFor(() => expect(mails).toHaveLength(1));
      expect(mails[0].to).toBe(email);
      const token = tokenIn(mailLink(mails[0]));

      expect(await visitor.send('POST', '/auth/reset-password', { token, password: 'Password12345' })).toMatchObject({
        status: 422,
        body: { details: { code: 'WEAK_PASSWORD' } },
      });
      expect((await visitor.send('POST', '/auth/reset-password', { token, password: NEW_PASSWORD })).status).toBe(204);
      expect((await visitor.send('POST', '/auth/reset-password', { token, password: NEW_PASSWORD })).status).toBe(410);
      expect((await browser.send('GET', '/me')).status).toBe(401);
      expect((await new Browser(app.baseUrl).login(email)).status).toBe(401);
      expect((await new Browser(app.baseUrl).login(email, NEW_PASSWORD)).status).toBe(200);
      await vi.waitFor(() => expect(mails).toHaveLength(2));
      expect(mails[1].subject).toMatch(/telah diubah/);
    });

    it('stay replaced when a sign-in or change with the old one is still under way', async () => {
      const { email, browser } = await member();
      await new Browser(app.baseUrl).send('POST', '/auth/forgot-password', { email });
      await vi.waitFor(() => expect(mails).toHaveLength(1));
      const thief = new Browser(app.baseUrl);
      const token = tokenIn(mailLink(mails[0]));
      const [, , reset] = await Promise.all([
        thief.login(email),
        browser.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'milik pencuri saja' }),
        new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token, password: NEW_PASSWORD }),
      ]);
      // Whatever order they were served in, nothing survives a reset that succeeded.
      if (reset.status === 204) {
        expect((await thief.send('GET', '/me')).status).toBe(401);
        expect((await browser.send('GET', '/me')).status).toBe(401);
        expect((await new Browser(app.baseUrl).login(email, 'milik pencuri saja')).status).toBe(401);
        expect((await new Browser(app.baseUrl).login(email, NEW_PASSWORD)).status).toBe(200);
      } else expect(reset.status).toBe(410);
    });

    it('do not wait for a mail that was never sent', async () => {
      const { email } = await member();
      const forgot = () => new Browser(app.baseUrl).send('POST', '/auth/forgot-password', { email });
      setMailTransportForTests({ sendMail: async () => { throw new Error('SMTP down'); } });
      await forgot();
      const links = () => getPgPool().query('SELECT 1 FROM password_reset_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = $1', [email]);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await vi.waitFor(async () => expect((await links()).rowCount).toBe(0));
      setMailTransportForTests({ sendMail: async (mail) => void mails.push(mail) });
      await forgot();
      await vi.waitFor(() => expect(mails).toHaveLength(1));
    });

    it('end the session of whoever was signed in where the link is used', async () => {
      const other = await member();
      const { email, browser: own } = await member();
      const { link } = await adminLink(email, 'Siti');
      expect((await other.browser.send('POST', '/auth/reset-password', { token: tokenIn(link), password: NEW_PASSWORD })).status).toBe(204);
      expect((await other.browser.send('GET', '/me')).status).toBe(401);
      expect((await own.send('GET', '/me')).status).toBe(401);
    });

    it('open the usual browser again after a reset, however often the old one was mistyped', async () => {
      const { email, browser } = await member();
      for (let i = 0; i < 6; i += 1) await browser.login(email, 'salah sekali ini');
      expect((await browser.login(email)).status).toBe(429);
      const { link } = await adminLink(email, 'Siti');
      await browser.send('POST', '/auth/reset-password', { token: tokenIn(link), password: NEW_PASSWORD });
      expect((await browser.login(email, NEW_PASSWORD)).status).toBe(200);
    });

    it('send one mail however often a link is asked for, and keep its link valid', async () => {
      const { email } = await member();
      await Promise.all(Array.from({ length: 8 }, () => new Browser(app.baseUrl).send('POST', '/auth/forgot-password', { email })));
      await vi.waitFor(() => expect(mails).toHaveLength(1));
      const { link } = await adminLink(email, 'Siti Rahma');
      expect((await new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token: tokenIn(mailLink(mails[0])), password: NEW_PASSWORD })).status).toBe(204);
      expect(mails.filter((mail) => String(mail.subject).includes('Atur ulang'))).toHaveLength(1);
      // Using one ends the others.
      expect((await new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token: tokenIn(link), password: NEW_PASSWORD })).status).toBe(410);
    });

    it('send no link for a request that is older than the new password', async () => {
      const { email } = await member();
      const askedAt = new Date();
      await getPgPool().query("UPDATE users SET password_changed_at = NOW() + INTERVAL '1 second' WHERE email = $1", [email]);
      await requestPasswordReset(email, {}, askedAt);
      expect(mails).toEqual([]);
      // Whoever forgets the new one right away gets another.
      await requestPasswordReset(email, {}, new Date(Date.now() + 2_000));
      expect(mails).toHaveLength(1);
    });

    it('can be reset while the address is locked', async () => {
      const { email } = await member();
      for (let i = 0; i < 6; i += 1) await new Browser(app.baseUrl).login(email, 'salah sekali ini');
      await new Browser(app.baseUrl).send('POST', '/auth/forgot-password', { email });
      await vi.waitFor(() => expect(mails).toHaveLength(1));
      await new Browser(app.baseUrl).send('POST', '/auth/reset-password', { token: tokenIn(mailLink(mails[0])), password: NEW_PASSWORD });
      expect((await new Browser(app.baseUrl).login(email, NEW_PASSWORD)).status).toBe(200);
    });

    it('are changed with the current one, ending the other sessions only', async () => {
      const { email, browser } = await member();
      const other = new Browser(app.baseUrl);
      await other.login(email);
      const change = (currentPassword: string, newPassword: string) =>
        browser.send('POST', '/auth/change-password', { currentPassword, newPassword });
      expect((await change('salah sekali ini', NEW_PASSWORD)).status).toBe(422);
      expect((await change(PASSWORD, PASSWORD)).status).toBe(422);
      const copied = Object.assign(new Browser(app.baseUrl), { cookie: browser.cookie });
      expect((await change(PASSWORD, NEW_PASSWORD)).status).toBe(200);
      expect((await browser.send('GET', '/me')).status).toBe(200);
      expect((await copied.refresh()).body.data).toBeNull();
      expect((await other.send('GET', '/me')).status).toBe(401);
      expect((await new Browser(app.baseUrl).login(email, NEW_PASSWORD)).status).toBe(200);
    });

    it('never appear in the audit trail', async () => {
      const { email, id } = await member();
      await new Browser(app.baseUrl).login(email, 'salah sekali ini');
      const { rows } = await getPgPool().query('SELECT event, details::text AS details FROM audit_logs WHERE user_id = $1', [id]);
      expect(rows.map((row) => row.event)).toEqual(expect.arrayContaining(['auth.invite_accepted', 'auth.login_failed']));
      expect(JSON.stringify(rows)).not.toMatch(/kuda|salah sekali|accounts\.invalid/);
    });
  });

  it('forgets old sessions, links and attempts at night', async () => {
    const { id } = await member();
    const pool = getPgPool();
    await pool.query("UPDATE user_sessions SET expires_at = NOW() - INTERVAL '31 days' WHERE user_id = $1", [id]);
    await purgeExpiredCredentials();
    expect((await pool.query('SELECT 1 FROM user_sessions WHERE user_id = $1', [id])).rowCount).toBe(0);
  });

  it('lets visitors see public figures and nothing else', async () => {
    const visitor = new Browser(app.baseUrl);
    expect((await visitor.send('GET', '/geo/choropleth?period=2026-01')).status).toBe(200);
    expect((await visitor.send('GET', '/analytics/overview?from=2026-01&to=2026-01')).status).toBe(401);
    expect((await visitor.send('GET', '/me')).status).toBe(401);
  });
});
