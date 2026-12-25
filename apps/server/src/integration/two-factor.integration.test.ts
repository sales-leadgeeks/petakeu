import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { adminLink } from '../cli/create-admin';
import { getPgPool } from '../db/postgres';
import { createApp } from '../server';
import { setMailTransportForTests } from '../services/mailer';
import { resealTwoFactorSecrets, resetTwoFactor } from '../services/two-factor-service';
import { Browser, PASSWORD, acceptLink, tokenIn } from '../test-utils/browser';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure } from '../test-utils/integration';
import { totpCode, totpStep } from '../utils/totp';

import type { SendMailOptions } from 'nodemailer';
import type { AppServer, IntegrationGate } from '../test-utils/integration';

const DOMAIN = 'two-factor.invalid';

let app: AppServer;
let mails: SendMailOptions[] = [];
let counter = 0;

interface Step {
  challenge: string;
  setup?: { secret: string; uri: string };
}

const now = (secret: string, offset = 0) => totpCode(secret, totpStep() + offset);

/** The code an app shows once the step of the last accepted code has passed. */
async function nextCode(userId: string, secret: string): Promise<string> {
  await getPgPool().query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [userId]);
  return now(secret);
}

async function member(role: 'admin' | 'viewer' = 'viewer') {
  counter += 1;
  const email = `orang${counter}@${DOMAIN}`;
  const { browser, id } = await acceptLink(app.baseUrl, (await adminLink(email, 'Undangan')).link, 'Siti Rahma');
  if (role !== 'admin') await getPgPool().query('UPDATE users SET role = $2 WHERE id = $1', [id, role]);
  return { email, browser, id };
}

/** An account with an app connected through the profile page. */
async function protectedMember(role: 'admin' | 'viewer' = 'viewer') {
  const person = await member(role);
  const setup = await person.browser.send('POST', '/auth/two-factor/setup', { password: PASSWORD });
  const { secret, token } = setup.body.data as unknown as { secret: string; token: string };
  const enabled = await person.browser.send('POST', '/auth/two-factor/enable', { token, code: now(secret) });
  expect(enabled.status).toBe(200);
  return { ...person, secret, recoveryCodes: enabled.body.data?.recoveryCodes as string[] };
}

async function firstStep(browser: Browser, email: string): Promise<Step> {
  const answer = await browser.login(email);
  expect(answer).toMatchObject({ status: 200, body: { data: { twoFactor: { challenge: expect.any(String) } } } });
  expect(answer.body.data?.accessToken).toBeUndefined();
  return answer.body.data?.twoFactor as Step;
}

const secondStep = (browser: Browser, challenge: string, code: string) =>
  browser.send('POST', '/auth/second-factor', { challenge, code }, '');

async function cleanUp() {
  const pool = getPgPool();
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM user_invites WHERE email LIKE $1', [`%@${DOMAIN}`]);
  await pool.query('DELETE FROM login_attempts');
}

describe('two-factor sign-in', { timeout: 30_000 }, () => {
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

  afterEach(() => {
    vi.stubEnv('REQUIRE_ADMIN_TWO_FACTOR', 'false');
  });

  afterAll(async () => {
    setMailTransportForTests(undefined);
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) await cleanUp();
    await closeIntegrationClients();
  });

  it('is off until a code from the app confirms it, and then asks for a code', async () => {
    const { browser, email } = await member();
    expect((await browser.send('GET', '/auth/two-factor')).body.data).toEqual({
      enabled: false, available: true, required: false, recoveryCodesLeft: 0, recoveryCodesKept: false,
    });
    expect((await browser.send('POST', '/auth/two-factor/setup', { password: 'bukan ini ya' })).status).toBe(422);
    const setup = (await browser.send('POST', '/auth/two-factor/setup', { password: PASSWORD })).body.data as unknown as
      { secret: string; uri: string; token: string };
    expect(setup.uri).toContain(`secret=${setup.secret}`);

    // Shown but not confirmed: signing in works as before.
    expect((await new Browser(app.baseUrl).login(email)).body.data?.accessToken).toBeTruthy();
    const wrong = await browser.send('POST', '/auth/two-factor/enable', { token: setup.token, code: now(setup.secret, 5) });
    expect(wrong).toMatchObject({ status: 422, body: { details: { code: 'WRONG_CODE' } } });

    const enabled = await browser.send('POST', '/auth/two-factor/enable', { token: setup.token, code: now(setup.secret) });
    const codes = enabled.body.data?.recoveryCodes as string[];
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/);
    expect((await browser.send('GET', '/auth/two-factor')).body.data).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
    await firstStep(new Browser(app.baseUrl), email);
    await vi.waitFor(() => expect(mails.some((mail) => String(mail.subject).includes('diaktifkan'))).toBe(true));
  });

  it('starts a session only with the challenge and a code that was not used before', async () => {
    const { email, id, secret } = await protectedMember();
    const browser = new Browser(app.baseUrl);
    const { challenge, setup } = await firstStep(browser, email);
    expect(setup).toBeUndefined();
    expect(browser.cookie).toBe('');
    // Neither the challenge nor a device token is an access token.
    expect((await browser.send('GET', '/me', undefined, challenge)).status).toBe(401);
    expect((await secondStep(browser, 'x'.repeat(40), now(secret))).status).toBe(401);

    // The code that connected the app was used then.
    const { rows } = await getPgPool().query<{ step: string }>('SELECT totp_last_step AS step FROM users WHERE id = $1', [id]);
    expect((await secondStep(browser, challenge, totpCode(secret, Number(rows[0].step)))).status).toBe(401);

    const code = await nextCode(id, secret);
    const both = await Promise.all([secondStep(browser, challenge, code), secondStep(new Browser(app.baseUrl), challenge, code)]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 401]);
  });

  it('accepts each recovery code once and tells the owner', async () => {
    const { email, recoveryCodes } = await protectedMember();
    const browser = new Browser(app.baseUrl);
    const { challenge } = await firstStep(browser, email);
    // People type them with capitals and spaces.
    expect((await secondStep(browser, challenge, recoveryCodes[0].toUpperCase().replaceAll('-', ' '))).status).toBe(200);
    expect((await browser.send('GET', '/auth/two-factor')).body.data).toMatchObject({ recoveryCodesLeft: 9 });
    await vi.waitFor(() => expect(mails.some((mail) => String(mail.subject).includes('Kode pemulihan'))).toBe(true));
    const again = await firstStep(new Browser(app.baseUrl), email);
    expect((await secondStep(new Browser(app.baseUrl), again.challenge, recoveryCodes[0])).status).toBe(401);
  });

  it('limits guesses, in the second step and for someone at an open screen', async () => {
    const { email, browser, id, secret } = await protectedMember();
    const { challenge } = await firstStep(new Browser(app.baseUrl), email);
    for (let i = 0; i < 5; i += 1) {
      expect((await secondStep(new Browser(app.baseUrl), challenge, now(secret, 50 + i))).status).toBe(401);
    }
    expect((await secondStep(new Browser(app.baseUrl), challenge, await nextCode(id, secret))).status).toBe(429);
    // Signing in with the password again does not give new guesses.
    const again = await firstStep(new Browser(app.baseUrl), email);
    expect((await secondStep(new Browser(app.baseUrl), again.challenge, now(secret))).status).toBe(429);
    // Someone at an open screen has a limit of their own.
    for (let i = 0; i < 5; i += 1) {
      expect((await browser.send('POST', '/auth/two-factor/disable', { code: now(secret, 50 + i) })).status).toBe(422);
    }
    expect((await browser.send('POST', '/auth/two-factor/disable', { code: now(secret) })).status).toBe(429);
  });

  it('lets the owner in from their usual browser while someone with the password keeps guessing', async () => {
    const { email, id, secret, browser, recoveryCodes } = await protectedMember();
    const thief = new Browser(app.baseUrl);
    const { challenge } = await firstStep(thief, email);
    for (let i = 0; i < 6; i += 1) await secondStep(thief, challenge, now(secret, 50 + i));
    const own = await firstStep(browser, email);
    expect((await secondStep(browser, own.challenge, await nextCode(id, secret))).status).toBe(200);
    // The owner learns about it, and the trail names the account.
    await vi.waitFor(() => expect(mails.filter((mail) => String(mail.subject).includes('Percobaan masuk'))).toHaveLength(1));
    const { rows } = await getPgPool().query("SELECT event FROM audit_logs WHERE user_id = $1 AND event LIKE 'auth.%code%' OR user_id = $1 AND event = 'auth.second_factor_failed'", [id]);
    expect(rows.filter((row) => row.event === 'auth.second_factor_failed')).toHaveLength(5);
    expect(rows.filter((row) => row.event === 'auth.login_code_asked')).toHaveLength(2);

    // Elsewhere, a new password opens the way again.
    const { link } = await adminLink(email, 'Siti');
    const elsewhere = new Browser(app.baseUrl);
    await elsewhere.send('POST', '/auth/reset-password', { token: tokenIn(link), password: 'trombon senja lumut' });
    const step = (await elsewhere.login(email, 'trombon senja lumut')).body.data?.twoFactor as Step;
    expect((await secondStep(elsewhere, step.challenge, recoveryCodes[0])).status).toBe(200);
  });

  it('ends the sessions of everyone who only showed the password', async () => {
    const { email, browser } = await member();
    const thief = new Browser(app.baseUrl);
    await thief.login(email);
    const { secret, token } = (await browser.send('POST', '/auth/two-factor/setup', { password: PASSWORD })).body.data as unknown as { secret: string; token: string };
    await browser.send('POST', '/auth/two-factor/enable', { token, code: now(secret) });
    expect((await thief.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'trombon senja lumut' })).status).toBe(401);
    expect((await thief.refresh()).body.data).toBeNull();
    expect((await browser.send('GET', '/me')).status).toBe(200);
  });

  it('answers every one of many simultaneous attempts, and lets one recovery code in once', async () => {
    const { email, recoveryCodes } = await protectedMember();
    for (const code of recoveryCodes.slice(0, 4)) {
      const { challenge } = await firstStep(new Browser(app.baseUrl), email);
      const answers = await Promise.all(Array.from({ length: 4 }, () => secondStep(new Browser(app.baseUrl), challenge, code)));
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 401, 401, 401]);
      await getPgPool().query('DELETE FROM login_attempts');
    }
  });

  it('remembers whether the recovery codes were written down', async () => {
    const { browser, id, secret } = await protectedMember();
    const kept = async () => (await browser.send('GET', '/auth/two-factor')).body.data?.recoveryCodesKept;
    expect(await kept()).toBe(false);
    expect((await browser.send('POST', '/auth/two-factor/recovery-codes/kept')).status).toBe(204);
    expect(await kept()).toBe(true);
    await browser.send('POST', '/auth/two-factor/recovery-codes', { code: await nextCode(id, secret) });
    expect(await kept()).toBe(false);
  });

  it('ends a challenge when the password changes', async () => {
    const { email, id, secret, browser } = await protectedMember();
    const { challenge } = await firstStep(new Browser(app.baseUrl), email);
    expect((await browser.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'trombon senja lumut' })).status).toBe(200);
    expect(await secondStep(new Browser(app.baseUrl), challenge, await nextCode(id, secret))).toMatchObject({
      status: 401, body: { details: { code: 'CHALLENGE_ENDED' } },
    });
  });

  it('cannot be switched off or given new recovery codes without a code', async () => {
    const { browser, id, email, secret, recoveryCodes } = await protectedMember();
    expect((await browser.send('POST', '/auth/two-factor/setup', { password: PASSWORD })).status).toBe(409);
    expect((await browser.send('POST', '/auth/two-factor/disable', { code: '000000' })).status).toBe(422);
    const renewed = await browser.send('POST', '/auth/two-factor/recovery-codes', { code: await nextCode(id, secret) });
    expect(renewed.body.data?.recoveryCodes).toHaveLength(10);
    expect((await browser.send('POST', '/auth/two-factor/disable', { code: recoveryCodes[0] })).status).toBe(422);
    expect((await browser.send('POST', '/auth/two-factor/disable', { code: (renewed.body.data?.recoveryCodes as string[])[0] })).status).toBe(204);
    expect((await new Browser(app.baseUrl).login(email)).body.data?.accessToken).toBeTruthy();
  });

  it('stores neither the secret nor the recovery codes readably, and survives a new AUTH_SECRET through a recovery code', async () => {
    const { id, secret, recoveryCodes } = await protectedMember();
    const { rows } = await getPgPool().query(
      `SELECT u.totp_secret, array_agg(c.code_hash) AS codes FROM users u JOIN user_recovery_codes c ON c.user_id = u.id
        WHERE u.id = $1 GROUP BY u.id`, [id]);
    const stored = JSON.stringify(rows);
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain(recoveryCodes[0].replaceAll('-', ''));
    await getPgPool().query("UPDATE users SET totp_secret = 'dari.kunci.lama' WHERE id = $1", [id]);
    const browser = new Browser(app.baseUrl);
    const { rows: users } = await getPgPool().query<{ email: string }>('SELECT email FROM users WHERE id = $1', [id]);
    const { challenge } = await firstStep(browser, users[0].email);
    expect((await secondStep(browser, challenge, now(secret))).status).toBe(401);
    expect((await secondStep(browser, challenge, recoveryCodes[1])).status).toBe(200);
  });

  it('keeps sessions and apps working through a rotation of AUTH_SECRET', async () => {
    const { browser, email, id, secret } = await protectedMember();
    const former = process.env.AUTH_SECRET!;
    try {
      vi.stubEnv('AUTH_SECRET', 'rahasia-baru-'.repeat(4));
      expect((await browser.send('GET', '/me')).status).toBe(401);
      vi.stubEnv('AUTH_SECRET_PREVIOUS', former);
      expect((await browser.send('GET', '/me')).status).toBe(200);
      expect(await resealTwoFactorSecrets()).toBeGreaterThanOrEqual(1);
      expect(await resealTwoFactorSecrets()).toBe(0);

      vi.stubEnv('AUTH_SECRET_PREVIOUS', '');
      expect((await browser.send('GET', '/me')).status).toBe(401);
      expect((await browser.refresh()).body.data?.accessToken).toBeTruthy();
      const { challenge } = await firstStep(browser, email);
      expect((await secondStep(browser, challenge, await nextCode(id, secret))).status).toBe(200);
    } finally {
      vi.stubEnv('AUTH_SECRET', former);
      vi.stubEnv('AUTH_SECRET_PREVIOUS', '');
    }
  });

  describe('required for administrators', () => {
    it('ends sign-ins without a code and sets the app up at the next one', async () => {
      const { email, id, browser } = await member('admin');
      const viewer = await member('viewer');
      vi.stubEnv('REQUIRE_ADMIN_TWO_FACTOR', 'true');
      expect((await browser.send('GET', '/users')).status).toBe(401);
      expect((await browser.refresh()).body.data).toBeNull();
      expect((await viewer.browser.send('GET', '/me')).status).toBe(200);

      const next = new Browser(app.baseUrl);
      const stranger = await firstStep(new Browser(app.baseUrl), email);
      const { challenge, setup } = await firstStep(next, email);
      // Someone else who knows the password has not seen the secret that gets stored.
      expect(stranger.setup?.secret).not.toBe(setup?.secret);
      const done = await secondStep(next, challenge, now(setup!.secret));
      expect(done.body.data?.recoveryCodes).toHaveLength(10);
      expect((await next.send('GET', '/users')).status).toBe(200);
      // The unused setup cannot replace the app that is connected now.
      expect((await secondStep(new Browser(app.baseUrl), stranger.challenge, now(stranger.setup!.secret))).status).toBe(401);

      expect(await next.send('POST', '/auth/two-factor/disable', { code: await nextCode(id, setup!.secret) })).toMatchObject({
        status: 409, body: { details: { code: 'TWO_FACTOR_REQUIRED' } },
      });
      const changed = await next.send('POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'trombon senja lumut' });
      expect(changed.status).toBe(200);
      expect((await next.send('GET', '/users')).status).toBe(200);
    });

    it('asks for it when an invitation is accepted and when a role is raised', async () => {
      vi.stubEnv('REQUIRE_ADMIN_TWO_FACTOR', 'true');
      counter += 1;
      const email = `orang${counter}@${DOMAIN}`;
      const browser = new Browser(app.baseUrl);
      const accepted = await browser.send('POST', '/auth/accept-invite', {
        token: tokenIn((await adminLink(email, 'Undangan')).link), name: 'Kepala Bapenda', password: PASSWORD,
      });
      const { challenge, setup } = accepted.body.data?.twoFactor as Step;
      expect((await browser.send('GET', '/me')).status).toBe(401);
      expect((await secondStep(browser, challenge, now(setup!.secret))).status).toBe(200);

      const raised = await member('admin').catch(() => null);
      expect(raised).toBeNull(); // Accepting no longer signs an administrator in by itself.
      vi.stubEnv('REQUIRE_ADMIN_TWO_FACTOR', 'false');
      const viewer = await member('viewer');
      vi.stubEnv('REQUIRE_ADMIN_TWO_FACTOR', 'true');
      const { rows } = await getPgPool().query<{ id: string }>('SELECT id::text AS id FROM users WHERE email = $1', [viewer.email]);
      expect((await browser.send('PATCH', `/users/${rows[0].id}`, { role: 'admin' })).status).toBe(200);
      expect((await viewer.browser.send('GET', '/me')).status).toBe(401);
    });
  });

  it('can be reset by another administrator, which ends the sessions', async () => {
    const admin = await member('admin');
    const { id, email, browser } = await protectedMember();
    expect((await browser.send('POST', `/users/${id}/reset-two-factor`)).status).toBe(403);
    // An open screen is not enough to weaken one's own account, however the id is written.
    for (const own of [admin.id, admin.id.toUpperCase()]) {
      expect((await admin.browser.send('POST', `/users/${own}/reset-two-factor`)).status).toBe(409);
      expect((await admin.browser.send('POST', `/users/${own}/reset-password`)).status).toBe(409);
      expect((await admin.browser.send('PATCH', `/users/${own}`, { email: `lain@${DOMAIN}` })).status).toBe(409);
      expect((await admin.browser.send('PATCH', `/users/${own}`, { role: 'viewer' })).status).toBe(409);
    }
    expect((await admin.browser.send('POST', `/users/${id}/reset-two-factor`)).status).toBe(204);
    expect((await browser.send('GET', '/me')).status).toBe(401);
    expect((await new Browser(app.baseUrl).login(email)).body.data?.accessToken).toBeTruthy();
    const { rows } = await getPgPool().query("SELECT user_id FROM audit_logs WHERE event = 'user.reset_two_factor' AND resource_id = $1", [id]);
    expect(rows).toEqual([{ user_id: admin.id }]);
    await expect(resetTwoFactor('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ statusCode: 404 });
  });
});
