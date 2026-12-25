import { DEV_USER_ID, loadEnv } from '../config/env';
import { loadOidcConfig } from '../config/oidc';
import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';
import { assertStrongPassword, hashPassword, needsRehash, verifyPassword } from '../utils/password';
import { hashSecret, newSecret } from '../utils/secure-token';

import { auditAuth } from './auth-audit';
import { NO_DEVICE, isKnownDevice } from './known-devices';
import { clearAttempts, countAttempt } from './login-attempts';
import { isMailConfigured, sendMail } from './mailer';
import { endAllSessions, lockSession, startSession } from './session-service';
import { completeSignIn, continueSignIn, secondFactorKeys, startSetup } from './two-factor-service';

import type { PoolClient } from 'pg';
import type { AccountRole, AccountUser, AuthOptions, ClientInfo, InvitePreview, IssuedSession, SignInResult } from '../types/auth';
import type { DeviceReader } from './known-devices';

type Queryable = Pick<PoolClient, 'query'>;

const RESET_LINK_HOURS = 1;
/** Anyone can ask for a link to any address, so its owner gets at most one mail in this time. */
const RESET_MAIL_MINUTES = 15;
const INVITE_LINK_DAYS = 7;

export const WRONG_CREDENTIALS = 'Email atau kata sandi salah';
const LINK_INVALID = 'Tautan ini tidak berlaku lagi. Minta tautan baru';

/** Whoever makes a request about their own account. */
export interface SignedInAccount {
  id: string;
  email: string;
  sessionId?: string;
}

interface AccountRow {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  password_hash: string | null;
  disabled: boolean;
}

const ACCOUNT_COLUMNS =
  'u.id::text AS id, u.email, u.name, u.role, u.password_hash, u.disabled_at IS NOT NULL AS disabled';

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toUser(row: AccountRow): AccountUser {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

const addressKey = (email: string) => hashSecret(email);
const knownDeviceKey = (email: string) => hashSecret(`known:${email}`);
/** For someone who is signed in and types the password again: strangers cannot lock that. */
const sessionKey = (sessionId: string | undefined) => hashSecret(`session:${sessionId}`);

/** Checks an address and password. Every failure looks and takes the same. */
async function checkPassword(
  email: string,
  password: string,
  info: ClientInfo,
  attemptKey: (account: AccountRow | undefined) => string,
): Promise<AccountRow> {
  const pool = getPgPool();
  const { rows } = await pool.query<AccountRow>(`SELECT ${ACCOUNT_COLUMNS} FROM users u WHERE u.email = $1`, [email]);
  const account = rows[0];
  const key = attemptKey(account);
  await countAttempt(key);
  if (!(await verifyPassword(password, account?.password_hash)) || !account) {
    await auditAuth('login_failed', account?.id, info);
    throw new AppError(WRONG_CREDENTIALS, 401, { code: 'WRONG_CREDENTIALS' });
  }
  await clearAttempts(pool, key);
  return account;
}

/**
 * Locks the account and makes sure that the password just checked is still its
 * password: checking takes a while, and the owner may have replaced it meanwhile.
 */
async function lockVerified(client: Queryable, account: AccountRow): Promise<void> {
  const { rows } = await client.query<AccountRow>(`SELECT ${ACCOUNT_COLUMNS} FROM users u WHERE u.id = $1 FOR UPDATE`, [account.id]);
  if (rows[0]?.password_hash !== account.password_hash || rows[0].disabled) {
    throw new AppError(WRONG_CREDENTIALS, 401, { code: 'WRONG_CREDENTIALS' });
  }
}

/**
 * People who come through the provider come through it always. Otherwise someone whom the provider has let go, or
 * lowered, would go on with their password here. An account that was never connected keeps its password, for the day
 * on which the provider does not answer. Returns the provider's name, or null when a password counts.
 */
export async function onlyThroughProvider(userId: string): Promise<string | null> {
  const sso = loadOidcConfig();
  if (!sso || sso.allowPasswords) return null;
  const { rowCount } = await getPgPool().query('SELECT 1 FROM user_identities WHERE user_id::text = $1 LIMIT 1', [userId]);
  return rowCount ? sso.label : null;
}

export async function login(emailInput: string, password: string, info: ClientInfo, devices: DeviceReader = NO_DEVICE): Promise<SignInResult> {
  const email = normaliseEmail(emailInput);
  const account = await checkPassword(email, password, info, (found) =>
    found && isKnownDevice(found, devices) ? knownDeviceKey(email) : addressKey(email),
  );
  if (account.disabled) {
    await auditAuth('login_refused', account.id, info, { reason: 'disabled' });
    throw new AppError('Akun Anda dinonaktifkan. Hubungi admin', 403, { code: 'ACCOUNT_DISABLED' });
  }
  const provider = await onlyThroughProvider(account.id);
  if (provider) {
    await auditAuth('login_refused', account.id, info, { reason: 'sso_only' });
    throw new AppError(`Akun Anda terhubung dengan ${provider}. Masuk lewat tombol itu`, 403, { code: 'SSO_ONLY' });
  }
  const stronger = account.password_hash && needsRehash(account.password_hash) ? await hashPassword(password) : null;
  const result = await inTransaction(async (client) => {
    await lockVerified(client, account);
    if (stronger) await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [account.id, stronger]);
    return continueSignIn(client, account.id, info);
  });
  await auditAuth('accessToken' in result ? 'login' : 'login_code_asked', account.id, info);
  return result;
}

/** The second step of a sign-in that asked for a code. */
export async function verifySecondFactor(challenge: string, code: string, info: ClientInfo, devices: DeviceReader) {
  const { session, recoveryCodes, usedRecoveryCode } = await completeSignIn(challenge, code, info, devices);
  await auditAuth('login', session.user.id, info, { secondFactor: usedRecoveryCode ? 'recovery_code' : 'app' });
  if (usedRecoveryCode) {
    void sendMail({
      to: session.user.email,
      subject: 'Kode pemulihan dipakai',
      paragraphs: [
        `Halo ${session.user.name},`,
        'Seseorang baru saja masuk ke akun Anda dengan salah satu kode pemulihan.',
        'Jika bukan Anda, segera ubah kata sandi dan hubungi admin Petakeu.',
      ],
    });
  }
  return { session, recoveryCodes };
}

/** Not 401: the session is fine, only the password typed again is wrong. */
function asWrongCurrent(error: unknown): never {
  if (error instanceof AppError && (error.details as { code?: string } | undefined)?.code === 'WRONG_CREDENTIALS') {
    throw new AppError('Kata sandi saat ini salah', 422, { code: 'WRONG_CREDENTIALS' });
  }
  throw error;
}

/** Setting up a second factor needs the password again, so that an open screen is not enough. */
export async function startTwoFactorSetup(user: SignedInAccount, password: string, info: ClientInfo) {
  await checkPassword(user.email, password, info, () => sessionKey(user.sessionId)).catch(asWrongCurrent);
  return startSetup(user.id);
}

function resetMail(name: string, email: string, link: string) {
  return {
    to: email,
    subject: 'Atur ulang kata sandi',
    paragraphs: [
      `Halo ${name},`,
      `Gunakan tautan di bawah untuk membuat kata sandi baru. Tautan berlaku ${RESET_LINK_HOURS} jam dan hanya dapat dipakai sekali.`,
      'Jika Anda tidak memintanya, abaikan pesan ini. Kata sandi Anda tidak berubah.',
    ],
    link: { label: 'Buat kata sandi baru', url: link },
  };
}

/** Secrets travel after `#`, which browsers do not send to servers or in referrers. */
export function webLink(path: string, secret: string): string {
  return `${loadEnv().appPublicUrl}${path}#token=${secret}`;
}

/**
 * Makes a reset link. Earlier ones keep working until one is used, so that a
 * stranger asking for links cannot take away the one the owner is about to open.
 */
export async function createResetLink(client: Queryable, userId: string, createdBy: string | null): Promise<string> {
  const secret = newSecret();
  await client.query(
    `INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_by)
     VALUES ($1, $2, NOW() + make_interval(hours => $3), $4)`,
    [hashSecret(secret), userId, RESET_LINK_HOURS, createdBy],
  );
  return webLink('/reset-password', secret);
}

export async function sendResetLink(user: { name: string; email: string }, link: string): Promise<boolean> {
  return sendMail(resetMail(user.name, user.email, link));
}

/** The caller answers the visitor first, then runs this, so the answer reveals nothing. */
export async function requestPasswordReset(emailInput: string, info: ClientInfo, askedAt = new Date()): Promise<void> {
  const { rows } = await getPgPool().query<AccountRow>(
    `SELECT ${ACCOUNT_COLUMNS} FROM users u WHERE u.email = $1 AND u.disabled_at IS NULL AND u.password_hash IS NOT NULL`,
    [normaliseEmail(emailInput)],
  );
  const account = rows[0];
  if (!account || !isMailConfigured()) return;
  const provider = await onlyThroughProvider(account.id);
  if (provider) {
    await sendMail({
      to: account.email,
      subject: 'Cara masuk ke Petakeu',
      paragraphs: [`Halo ${account.name},`, `Seseorang meminta tautan kata sandi untuk akun Anda. Akun ini masuk lewat ${provider}; kata sandinya diatur di sana, bukan di Petakeu.`],
      link: { label: 'Buka halaman masuk', url: `${loadEnv().appPublicUrl}/login` },
    });
    return;
  }
  const link = await inTransaction(async (client) => {
    const { rows: [now] } = await client.query<{ password_changed_at: Date | null }>('SELECT password_changed_at FROM users WHERE id = $1 FOR UPDATE', [account.id]);
    // Asked several times at once, and one of the links has been used by now.
    if (now?.password_changed_at && now.password_changed_at > askedAt) return null;
    const recent = await client.query(
      `SELECT 1 FROM password_reset_tokens
        WHERE user_id = $1 AND created_by IS NULL AND created_at > NOW() - make_interval(mins => $2)`,
      [account.id, RESET_MAIL_MINUTES],
    );
    return recent.rowCount ? null : createResetLink(client, account.id, null);
  });
  // The mail sent a moment ago still works.
  if (!link) return;
  if (!(await sendResetLink(account, link))) {
    // Nobody received it, so the next request must not wait for it.
    await getPgPool().query('DELETE FROM password_reset_tokens WHERE token_hash = $1', [hashSecret(link.slice(link.indexOf('=') + 1))]);
    return;
  }
  await auditAuth('reset_requested', account.id, info);
}

async function setPassword(client: Queryable, account: AccountRow, password: string): Promise<void> {
  await client.query(
    'UPDATE users SET password_hash = $2, password_changed_at = NOW(), updated_at = NOW() WHERE id = $1',
    [account.id, await hashPassword(password)],
  );
  await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [account.id]);
  await clearAttempts(client, addressKey(account.email), knownDeviceKey(account.email), ...secondFactorKeys(account.id));
  await endAllSessions(client, account.id);
}

function notifyPasswordChanged(account: AccountRow): void {
  void sendMail({
    to: account.email,
    subject: 'Kata sandi Anda telah diubah',
    paragraphs: [
      `Halo ${account.name},`,
      'Kata sandi akun Petakeu Anda baru saja diubah, dan sesi di perangkat lain diakhiri.',
      'Jika bukan Anda yang mengubahnya, segera hubungi admin Petakeu.',
    ],
  });
}

/** Someone who has since lost the administrator role must not get back in through links they made. `column` needs its table's alias. */
const stillTrusted = (column: string, trusted: string) =>
  `(${column} LIKE 'system:%' OR ${column} = ${trusted}
     OR EXISTS (SELECT 1 FROM users maker WHERE maker.id::text = ${column} AND maker.role = 'admin' AND maker.disabled_at IS NULL))`;
const trustedActor = () => (loadEnv().authDisabled ? DEV_USER_ID : null);

export async function resetPassword(secret: string, password: string, info: ClientInfo): Promise<void> {
  const account = await inTransaction(async (client) => {
    const { rows } = await client.query<AccountRow>(
      `SELECT ${ACCOUNT_COLUMNS}
         FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > NOW() AND u.disabled_at IS NULL
          AND (t.created_by IS NULL OR ${stillTrusted('t.created_by', '$2')})
          FOR UPDATE OF t, u`,
      [hashSecret(secret), trustedActor()],
    );
    const found = rows[0];
    if (!found) throw new AppError(LINK_INVALID, 410, { code: 'LINK_INVALID' });
    assertStrongPassword(password, found);
    await setPassword(client, found, password);
    return found;
  });
  await auditAuth('password_reset', account.id, info);
  notifyPasswordChanged(account);
}

export async function changePassword(
  user: SignedInAccount,
  currentPassword: string,
  newPassword: string,
  info: ClientInfo,
): Promise<IssuedSession> {
  const provider = await onlyThroughProvider(user.id);
  if (provider) throw new AppError(`Akun Anda masuk lewat ${provider}. Ubah kata sandinya di sana`, 409, { code: 'SSO_ONLY' });
  const account = await checkPassword(user.email, currentPassword, info, () => sessionKey(user.sessionId)).catch(asWrongCurrent);
  if (currentPassword === newPassword) {
    throw new AppError('Kata sandi baru harus berbeda dari yang lama', 422, { code: 'WEAK_PASSWORD' });
  }
  assertStrongPassword(newPassword, account);
  // This browser goes on with a new session as well, in case someone holds a copy of the old one.
  const session = await inTransaction(async (client) => {
    await lockVerified(client, account);
    const current = await lockSession(client, user.sessionId);
    if (!current) throw new AppError('Sesi Anda sudah berakhir. Masuk kembali', 401, { code: 'SESSION_ENDED' });
    await setPassword(client, account, newPassword);
    return startSession(client, toUser(account), info, { secondFactor: current.secondFactor });
  }).catch(asWrongCurrent);
  await auditAuth('password_changed', account.id, info);
  notifyPasswordChanged(account);
  return session;
}

export interface NewInvite {
  email: string;
  name: string;
  role: AccountRole;
  regionIds: string[];
}

/** Makes an invitation link; an earlier open invitation for the address stops working. */
export async function createInviteLink(client: Queryable, invite: NewInvite, createdBy: string): Promise<string> {
  const email = normaliseEmail(invite.email);
  // Two invitations for one address at the same moment would both find no open one.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`petakeu:invite:${email}`]);
  const existing = await client.query('SELECT 1 FROM users WHERE email = $1', [email]);
  if (existing.rowCount) throw new AppError('Email ini sudah memiliki akun', 409, { code: 'EMAIL_TAKEN' });
  const secret = newSecret();
  await client.query(
    'UPDATE user_invites SET revoked_at = NOW() WHERE email = $1 AND accepted_at IS NULL AND revoked_at IS NULL',
    [email],
  );
  await client.query(
    `INSERT INTO user_invites (token_hash, email, name, role, region_ids, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5::uuid[], $6, NOW() + make_interval(days => $7))`,
    [hashSecret(secret), email, invite.name.trim(), invite.role, invite.regionIds, createdBy, INVITE_LINK_DAYS],
  );
  return webLink('/accept-invite', secret);
}

export async function sendInvite(invite: { name: string; email: string }, link: string): Promise<boolean> {
  return sendMail({
    to: normaliseEmail(invite.email),
    subject: 'Undangan untuk menggunakan Petakeu',
    paragraphs: [
      `Halo ${invite.name.trim()},`,
      'Anda diundang untuk menggunakan Petakeu, aplikasi pemantauan pendapatan daerah.',
      `Buka tautan di bawah untuk membuat kata sandi. Tautan berlaku ${INVITE_LINK_DAYS} hari dan hanya dapat dipakai sekali.`,
    ],
    link: { label: 'Terima undangan', url: link },
  });
}

interface InviteRow {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  region_ids: string[];
  created_by: string;
  expires_at: Date;
}

async function findInvite(client: Queryable, secret: string, lock = false): Promise<InviteRow> {
  const { rows } = await client.query<InviteRow>(
    `SELECT id::text AS id, email, name, role, region_ids::text[] AS region_ids, created_by, expires_at
       FROM user_invites i
      WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()
        AND ${stillTrusted('i.created_by', '$2')}${lock ? ' FOR UPDATE' : ''}`,
    [hashSecret(secret), trustedActor()],
  );
  if (!rows[0]) throw new AppError(LINK_INVALID, 410, { code: 'LINK_INVALID' });
  return rows[0];
}

export async function previewInvite(secret: string): Promise<InvitePreview> {
  const invite = await findInvite(getPgPool(), secret);
  return { email: invite.email, name: invite.name, role: invite.role, expiresAt: invite.expires_at.toISOString() };
}

/** Uses up the open invitation for a proven address, if there is one: signing in through the provider answers it. */
export async function takeInviteFor(
  client: Queryable,
  email: string,
): Promise<{ role: AccountRole; regionIds: string[]; createdBy: string } | null> {
  const { rows } = await client.query<{ role: AccountRole; regionIds: string[]; createdBy: string }>(
    `UPDATE user_invites i SET accepted_at = NOW()
      WHERE i.email = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW()
        AND ${stillTrusted('i.created_by', '$2')}
      RETURNING i.role, i.region_ids::text[] AS "regionIds", i.created_by AS "createdBy"`,
    [email, trustedActor()],
  );
  return rows[0] ?? null;
}

/** Creates the account an invitation describes and signs it in. */
export async function acceptInvite(secret: string, name: string, password: string, info: ClientInfo): Promise<SignInResult> {
  const { userId, result } = await inTransaction(async (client) => {
    const invite = await findInvite(client, secret, true);
    assertStrongPassword(password, { email: invite.email, name });
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO users (email, name, role, password_hash, password_changed_at, created_by)
       VALUES ($1, $2, $3, $4, NOW(), $5)
       ON CONFLICT (email) DO NOTHING RETURNING id::text AS id`,
      [invite.email, name.trim(), invite.role, await hashPassword(password), invite.created_by],
    );
    if (!rows[0]) throw new AppError('Email ini sudah memiliki akun. Silakan masuk', 409, { code: 'EMAIL_TAKEN' });
    const userId = rows[0].id;
    if (invite.region_ids.length > 0) {
      await client.query(
        `INSERT INTO user_region_scopes (user_sub, region_id, created_by)
         SELECT $1, region_id, $3 FROM unnest($2::uuid[]) AS region_id`,
        [userId, invite.region_ids, invite.created_by],
      );
    }
    await client.query('UPDATE user_invites SET accepted_at = NOW() WHERE id = $1', [invite.id]);
    await clearAttempts(client, addressKey(invite.email));
    return { userId, result: await continueSignIn(client, userId, info) };
  });
  await auditAuth('invite_accepted', userId, info);
  return result;
}

export async function updateName(userId: string, name: string): Promise<AccountUser> {
  const { rows } = await getPgPool().query<AccountRow>(
    `UPDATE users u SET name = $2, updated_at = NOW() WHERE u.id::text = $1 RETURNING ${ACCOUNT_COLUMNS}`,
    [userId, name.trim()],
  );
  if (!rows[0]) throw new AppError('Akun tidak ditemukan', 404);
  return toUser(rows[0]);
}

export function authOptions(): AuthOptions {
  const sso = loadOidcConfig();
  return {
    passwordResetByEmail: isMailConfigured(),
    sso: sso && { label: sso.label, decidesAccess: Boolean(sso.roleClaim || sso.regionClaim), passwords: sso.allowPasswords },
  };
}
