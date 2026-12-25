import { randomBytes } from 'node:crypto';

import { loadEnv } from '../config/env';
import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';
import { hashSecret } from '../utils/secure-token';
import { reseal, seal, unseal } from '../utils/secret-box';
import { matchTotp, newTotpSecret, toBase32, totpUri } from '../utils/totp';

import { auditAuth } from './auth-audit';
import { isKnownDevice, passwordMark } from './known-devices';
import { FREE_ATTEMPTS, clearAttempts, countAttempt } from './login-attempts';
import { sendMail } from './mailer';
import { onlyThroughProvider } from './provider-only';
import { endAllSessions, readPurposeToken, signPurposeToken, startSession } from './session-service';

import type { PoolClient } from 'pg';
import type { DeviceReader } from './known-devices';
import type { AccountUser, ClientInfo, IssuedSession, SignInResult, TwoFactorSetup, TwoFactorStatus } from '../types/auth';

type Queryable = Pick<PoolClient, 'query'>;

const SEAL_PURPOSE = 'totp';
const CHALLENGE_PURPOSE = 'second-factor';
const SETUP_PURPOSE = 'second-factor-setup';
/** Long enough to install an app first. */
const TOKEN_SECONDS = 15 * 60;
const RECOVERY_CODES = 10;

const WRONG_CODE = 'Kode salah atau sudah dipakai';
const ALREADY_ON = 'Autentikasi dua langkah sudah aktif';
const ENDED = 'Waktu untuk memasukkan kode habis. Masuk kembali dari awal';

interface FactorRow {
  id: string;
  email: string;
  name: string;
  role: AccountUser['role'];
  password_hash: string | null;
  disabled: boolean;
  secret: string | null;
  enabled: boolean;
  last_step: string | null;
}

/** Locks the account, so that one code cannot be used twice at the same moment. */
async function lockAccount(client: Queryable, userId: string): Promise<FactorRow> {
  const { rows } = await client.query<FactorRow>(
    `SELECT id::text AS id, email, name, role, password_hash, disabled_at IS NOT NULL AS disabled,
            totp_secret AS secret, totp_enabled_at IS NOT NULL AS enabled, totp_last_step AS last_step
       FROM users WHERE id = $1 FOR UPDATE`,
    [userId],
  );
  if (!rows[0]) throw new AppError('Akun tidak ditemukan', 404);
  return rows[0];
}

const toUser = ({ id, email, name, role }: FactorRow): AccountUser => ({ id, email, name, role });
const isRequired = (role: string) => role === 'admin' && loadEnv().requireAdminTwoFactor;
const attemptKey = (userId: string) => hashSecret(`second-factor:${userId}`);
/** Someone who only has the password cannot lock the owner's own browser out of the second step. */
const knownDeviceKey = (userId: string) => hashSecret(`second-factor-known:${userId}`);
const sessionKey = (sessionId: string | undefined) => hashSecret(`second-factor-session:${sessionId}`);
export const secondFactorKeys = (userId: string) => [attemptKey(userId), knownDeviceKey(userId)];

/** A new secret for an app. It is stored once the app has shown a correct code, so nobody else can have seen it. */
function newSetup(row: FactorRow): { setup: Omit<TwoFactorSetup, 'token'>; sealed: string } {
  const secret = newTotpSecret();
  return { setup: { secret, uri: totpUri(secret, row.email) }, sealed: seal(SEAL_PURPOSE, secret) };
}

/**
 * Goes on after a proven password, invitation or provider sign-in: starts the
 * session, or asks for the second factor first. Call inside a transaction.
 */
export async function continueSignIn(
  client: Queryable,
  userId: string,
  info: ClientInfo,
  { secondFactorShown = false, sessionHours }: { secondFactorShown?: boolean; sessionHours?: number } = {},
): Promise<SignInResult> {
  const row = await lockAccount(client, userId);
  if (secondFactorShown || (!row.enabled && !isRequired(row.role))) {
    return startSession(client, toUser(row), info, { secondFactor: secondFactorShown, hours: sessionHours });
  }
  const challenge = (claims: object) => signPurposeToken(CHALLENGE_PURPOSE, row.id, TOKEN_SECONDS, { mark: passwordMark(row), hours: sessionHours, ...claims });
  if (row.enabled) return { twoFactor: { challenge: challenge({}) } };
  const { setup, sealed } = newSetup(row);
  return { twoFactor: { challenge: challenge({ sealed }), setup } };
}

const normaliseCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Accepts a code from the app, or uses up a recovery code. */
async function useFactor(client: Queryable, row: FactorRow, code: string): Promise<'app' | 'recovery' | null> {
  const typed = normaliseCode(code);
  // Unreadable when AUTH_SECRET was replaced without AUTH_SECRET_PREVIOUS; recovery codes still work then.
  const secret = row.secret && unseal(SEAL_PURPOSE, row.secret);
  const step = secret ? matchTotp(secret, typed, row.last_step === null ? null : Number(row.last_step)) : null;
  if (step !== null) {
    await client.query('UPDATE users SET totp_last_step = $2 WHERE id = $1', [row.id, step]);
    return 'app';
  }
  const { rowCount } = await client.query(
    'UPDATE user_recovery_codes SET used_at = NOW() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL',
    [row.id, hashSecret(typed)],
  );
  return rowCount ? 'recovery' : null;
}

async function replaceRecoveryCodes(client: Queryable, userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, () => toBase32(randomBytes(10)).toLowerCase());
  await client.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
  await client.query('UPDATE users SET recovery_codes_kept_at = NULL WHERE id = $1', [userId]);
  await client.query('INSERT INTO user_recovery_codes (user_id, code_hash) SELECT $1, unnest($2::text[])', [userId, codes.map(hashSecret)]);
  return codes.map((code) => (code.match(/.{4}/g) ?? []).join('-'));
}

/** Stores a new app's secret when `code` proves that the app has it, and hands out recovery codes. */
async function enable(client: Queryable, row: FactorRow, sealed: unknown, code: string): Promise<string[] | null> {
  const secret = typeof sealed === 'string' ? unseal(SEAL_PURPOSE, sealed) : null;
  if (!secret) throw new AppError(ENDED, 401, { code: 'CHALLENGE_ENDED' });
  const step = matchTotp(secret, normaliseCode(code), null);
  if (step === null) return null;
  await client.query('UPDATE users SET totp_secret = $2, totp_enabled_at = NOW(), totp_last_step = $3 WHERE id = $1', [row.id, sealed, step]);
  return replaceRecoveryCodes(client, row.id);
}

export interface CompletedSignIn {
  session: IssuedSession;
  /** Only when this sign-in set up the app. */
  recoveryCodes?: string[];
  usedRecoveryCode: boolean;
}

/** Second step of a sign-in: the code that belongs to the challenge from the first. */
export async function completeSignIn(
  challenge: string,
  code: string,
  info: ClientInfo,
  devices: DeviceReader,
): Promise<CompletedSignIn> {
  const read = readPurposeToken(CHALLENGE_PURPOSE, challenge);
  if (!read) throw new AppError(ENDED, 401, { code: 'CHALLENGE_ENDED' });
  const { rows } = await getPgPool().query<Pick<FactorRow, 'email' | 'name' | 'password_hash' | 'enabled'>>(
    'SELECT email, name, password_hash, totp_enabled_at IS NOT NULL AS enabled FROM users WHERE id = $1', [read.subject]);
  const owner = rows[0];
  if (!owner) throw new AppError(ENDED, 401, { code: 'CHALLENGE_ENDED' });
  const key = isKnownDevice(owner, devices) ? knownDeviceKey(read.subject) : attemptKey(read.subject);
  const failures = await countAttempt(key);
  const wrongCode = async () => {
    await auditAuth('second_factor_failed', read.subject, info);
    if (failures === FREE_ATTEMPTS && owner.enabled) {
      notify(owner, 'Percobaan masuk ke akun Anda', 'Seseorang yang mengetahui kata sandi Anda berulang kali memasukkan kode autentikasi yang salah. Segera ubah kata sandi Anda.');
    }
  };
  return inTransaction(async (client) => {
    const row = await lockAccount(client, read.subject);
    if (row.disabled || read.claims.mark !== passwordMark(row)) throw new AppError(ENDED, 401, { code: 'CHALLENGE_ENDED' });
    // Begun with a password, and connected to the provider since: that password does not count any more.
    if (read.claims.hours === undefined && (await onlyThroughProvider(row.id, client))) throw new AppError(ENDED, 401, { code: 'CHALLENGE_ENDED' });
    const recoveryCodes = row.enabled ? undefined : await enable(client, row, read.claims.sealed, code);
    const used = row.enabled ? await useFactor(client, row, code) : recoveryCodes && 'app';
    if (!used) throw new AppError(WRONG_CODE, 401, { code: 'WRONG_CODE' });
    await clearAttempts(client, key);
    const session = await startSession(client, toUser(row), info, {
      secondFactor: true,
      hours: typeof read.claims.hours === 'number' ? read.claims.hours : undefined,
    });
    return { session, usedRecoveryCode: used === 'recovery', ...(recoveryCodes ? { recoveryCodes } : {}) };
  }).catch(async (error: unknown) => {
    if (error instanceof AppError && error.message === WRONG_CODE) await wrongCode();
    throw error;
  });
}

export async function twoFactorStatus(userId: string): Promise<TwoFactorStatus> {
  const { rows } = await getPgPool().query<TwoFactorStatus & { role: string }>(
    `SELECT u.role, u.totp_enabled_at IS NOT NULL AS enabled, u.password_hash IS NOT NULL AS available,
            u.recovery_codes_kept_at IS NOT NULL AS "recoveryCodesKept",
            (SELECT COUNT(*)::int FROM user_recovery_codes c WHERE c.user_id = u.id AND c.used_at IS NULL) AS "recoveryCodesLeft"
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  if (!rows[0]) throw new AppError('Akun tidak ditemukan', 404);
  const { role, ...status } = rows[0];
  return { ...status, required: isRequired(role) };
}

/** Starts setting up an app for someone who is signed in and has just typed their password. */
export async function startSetup(userId: string): Promise<TwoFactorSetup> {
  const row = await inTransaction((client) => lockAccount(client, userId));
  if (row.enabled) throw new AppError(ALREADY_ON, 409);
  const { setup, sealed } = newSetup(row);
  return { ...setup, token: signPurposeToken(SETUP_PURPOSE, row.id, TOKEN_SECONDS, { sealed }) };
}

function notify(row: Pick<FactorRow, 'email' | 'name'>, subject: string, what: string): void {
  void sendMail({
    to: row.email,
    subject,
    paragraphs: [`Halo ${row.name},`, what, 'Jika bukan Anda yang melakukannya, segera hubungi admin Petakeu.'],
  });
}

interface SessionOwner {
  id: string;
  sessionId?: string;
}

/** Runs `work` for someone who is signed in and has just shown a valid code. */
async function withCode<T>({ id: userId, sessionId }: SessionOwner, code: string, work: (client: Queryable, row: FactorRow) => Promise<T>): Promise<T> {
  await countAttempt(sessionKey(sessionId));
  return inTransaction(async (client) => {
    const row = await lockAccount(client, userId);
    if (!row.enabled) throw new AppError('Autentikasi dua langkah belum aktif', 409);
    // Not 401: the session is fine, only the typed code is wrong.
    if (!(await useFactor(client, row, code))) throw new AppError(WRONG_CODE, 422, { code: 'WRONG_CODE' });
    await clearAttempts(client, sessionKey(sessionId));
    return work(client, row);
  });
}

export async function finishSetup({ id: userId, sessionId }: SessionOwner, token: string, code: string): Promise<string[]> {
  const read = readPurposeToken(SETUP_PURPOSE, token);
  if (read?.subject !== userId) throw new AppError('Waktu untuk memindai kode habis. Mulai lagi', 409, { code: 'SETUP_ENDED' });
  const { row, codes } = await inTransaction(async (client) => {
    const account = await lockAccount(client, userId);
    if (account.enabled) throw new AppError(ALREADY_ON, 409);
    const recovery = await enable(client, account, read.claims.sealed, code);
    if (!recovery) throw new AppError(WRONG_CODE, 422, { code: 'WRONG_CODE' });
    await client.query('UPDATE user_sessions SET second_factor = TRUE WHERE id = $1', [sessionId]);
    // Whoever is signed in elsewhere has only shown the password.
    await endAllSessions(client, userId, sessionId ?? null);
    return { row: account, codes: recovery };
  });
  notify(row, 'Autentikasi dua langkah diaktifkan', 'Mulai sekarang, masuk ke Petakeu memerlukan kode dari aplikasi autentikator Anda.');
  return codes;
}

export function renewRecoveryCodes(owner: SessionOwner, code: string): Promise<string[]> {
  return withCode(owner, code, (client) => replaceRecoveryCodes(client, owner.id));
}

/** The owner says that the codes shown last are written down. */
export async function keepRecoveryCodes(userId: string): Promise<void> {
  await getPgPool().query('UPDATE users SET recovery_codes_kept_at = NOW() WHERE id = $1 AND totp_enabled_at IS NOT NULL', [userId]);
}

async function clearFactor(client: Queryable, userId: string): Promise<void> {
  await client.query('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1', [userId]);
  await client.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
  await client.query('UPDATE user_sessions SET second_factor = FALSE WHERE user_id = $1', [userId]);
}

export async function disable(owner: SessionOwner, code: string): Promise<void> {
  const row = await withCode(owner, code, async (client, account) => {
    if (isRequired(account.role)) throw new AppError('Admin wajib memakai autentikasi dua langkah', 409, { code: 'TWO_FACTOR_REQUIRED' });
    await clearFactor(client, owner.id);
    return account;
  });
  notify(row, 'Autentikasi dua langkah dimatikan', 'Masuk ke Petakeu tidak lagi memerlukan kode dari aplikasi autentikator.');
}

/** For someone who lost both the app and the recovery codes, on the word of an administrator. Their sessions end as well. */
export async function resetTwoFactor(userId: string): Promise<void> {
  const row = await inTransaction(async (client) => {
    const account = await lockAccount(client, userId);
    await clearFactor(client, userId);
    await clearAttempts(client, ...secondFactorKeys(userId));
    await endAllSessions(client, userId);
    return account;
  });
  notify(row, 'Autentikasi dua langkah diatur ulang', 'Admin mengatur ulang autentikasi dua langkah akun Anda. Aktifkan kembali di halaman Profil & keamanan.');
}

/** After a rotation of AUTH_SECRET: moves secrets to the new one, so that the old one can be dropped. Returns how many. */
export async function resealTwoFactorSecrets(): Promise<number> {
  if (!loadEnv().authSecretPrevious) return 0;
  const { rows } = await getPgPool().query<{ id: string; secret: string }>(
    'SELECT id::text AS id, totp_secret AS secret FROM users WHERE totp_secret IS NOT NULL',
  );
  let moved = 0;
  for (const { id, secret } of rows) {
    const resealed = reseal(SEAL_PURPOSE, secret);
    if (!resealed) continue;
    // Only if nobody has connected another app meanwhile.
    const { rowCount } = await getPgPool().query('UPDATE users SET totp_secret = $3 WHERE id = $1 AND totp_secret = $2', [id, secret, resealed]);
    moved += rowCount ?? 0;
  }
  return moved;
}
