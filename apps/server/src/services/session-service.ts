import { randomUUID } from 'node:crypto';

import jwt from 'jsonwebtoken';

import { loadEnv } from '../config/env';
import { getPgPool } from '../db/postgres';
import { AppError } from '../utils/app-error';
import { hashSecret, newSecret } from '../utils/secure-token';

import { logAudit } from './audit-service';

import type { PoolClient } from 'pg';
import type { AccountRole, AccountUser, ClientInfo, IssuedSession, SessionListItem } from '../types/auth';

/**
 * A sign-in is a row in `user_sessions`. The browser holds a short-lived access
 * token, checked against that row on every request, and a refresh token that is
 * replaced each time it is used.
 */

type Queryable = Pick<PoolClient, 'query'>;

export const ACCESS_TOKEN_SECONDS = 15 * 60;
/** Unused this long, a session ends. */
const IDLE_DAYS = 7;
/** However busy, a session ends after this long. */
const MAX_DAYS = 30;
/** A second tab, or a retry after a lost answer, may present the same token within this time. */
const REUSE_GRACE_SECONDS = 60;

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const USER_COLUMNS = 'u.id::text AS id, u.email, u.name, u.role';

/**
 * Sessions `s` of users `u` that still count. Whoever has a second factor, or must
 * have one, needs a session that proved it, also when the role or the rule is new.
 */
const usable = (adminNeedsSecondFactor: string) =>
  `s.revoked_at IS NULL AND s.expires_at > NOW() AND u.disabled_at IS NULL
   AND (s.second_factor OR NOT (u.totp_enabled_at IS NOT NULL OR (${adminNeedsSecondFactor} AND u.role = 'admin')))`;

function toUser(row: UserRow): AccountUser {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

function signingKey(): string {
  const { authSecret } = loadEnv();
  if (!authSecret) throw new Error('AUTH_SECRET is not set');
  return authSecret;
}

/** Checks signature, issuer, audience and age, with the current secret and then the one before it. */
function verifyToken(token: string, audience: string): jwt.JwtPayload | null {
  const { authIssuer, authSecretPrevious } = loadEnv();
  for (const secret of [signingKey(), authSecretPrevious]) {
    if (!secret) continue;
    try {
      const claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: authIssuer, audience });
      return typeof claims === 'object' ? claims : null;
    } catch {
      // Not signed with this one, or no longer valid.
    }
  }
  return null;
}

function signAccessToken(userId: string, sessionId: string): string {
  const { authIssuer, authAudience } = loadEnv();
  return jwt.sign({ sid: sessionId }, signingKey(), {
    algorithm: 'HS256',
    subject: userId,
    issuer: authIssuer,
    audience: authAudience,
    expiresIn: ACCESS_TOKEN_SECONDS,
  });
}

/** A signed statement for one purpose only; access tokens and other purposes do not accept it. */
export function signPurposeToken(purpose: string, subject: string, seconds: number, claims: Record<string, unknown> = {}): string {
  const { authIssuer, authAudience } = loadEnv();
  return jwt.sign({ ...claims, jti: randomUUID() }, signingKey(), {
    algorithm: 'HS256', subject, issuer: authIssuer, audience: `${authAudience}:${purpose}`, expiresIn: seconds,
  });
}

export function readPurposeToken(purpose: string, token: string): { subject: string; id: string; claims: Record<string, unknown> } | null {
  const claims = verifyToken(token, `${loadEnv().authAudience}:${purpose}`);
  return claims?.sub && claims.jti ? { subject: claims.sub, id: claims.jti, claims } : null;
}

/** Whose access token this is, by its signature alone. Good enough to count requests, not to let anyone in. */
export function accountOfToken(token: string | undefined): string | null {
  if (!token || !loadEnv().authSecret) return null;
  return verifyToken(token, loadEnv().authAudience)?.sub ?? null;
}

/** Session id of a valid access token, or null. */
function readAccessToken(token: string): string | null {
  const sessionId = String(verifyToken(token, loadEnv().authAudience)?.sid);
  return UUID.test(sessionId) ? sessionId : null;
}

/**
 * The account behind an access token, read from the database so that a changed
 * role, a disabled account or an ended session takes effect on the next request.
 */
export async function authenticateAccessToken(token: string): Promise<{ user: AccountUser; sessionId: string } | null> {
  const sessionId = readAccessToken(token);
  if (!sessionId) return null;
  const { rows } = await getPgPool().query<UserRow>(
    `SELECT ${USER_COLUMNS}
       FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND ${usable('$2')}`,
    [sessionId, loadEnv().requireAdminTwoFactor],
  );
  return rows[0] ? { user: toUser(rows[0]), sessionId } : null;
}

async function issueTokens(
  client: Queryable,
  user: AccountUser,
  sessionId: string,
  expiresAt: Date,
  parentHash: string | null = null,
): Promise<IssuedSession> {
  const refreshToken = newSecret();
  await client.query('INSERT INTO refresh_tokens (token_hash, session_id, parent_hash) VALUES ($1, $2, $3)', [
    hashSecret(refreshToken),
    sessionId,
    parentHash,
  ]);
  return {
    accessToken: signAccessToken(user.id, sessionId),
    expiresIn: ACCESS_TOKEN_SECONDS,
    user,
    refreshToken,
    refreshExpiresAt: expiresAt,
  };
}

/** Starts a session for a user whose identity has just been proven. `hours` limits it further than usual. */
export async function startSession(
  client: Queryable,
  user: AccountUser,
  info: ClientInfo,
  { secondFactor = false, hours }: { secondFactor?: boolean; hours?: number } = {},
): Promise<IssuedSession> {
  const { rows } = await client.query<{ id: string; expires_at: Date }>(
    `INSERT INTO user_sessions (user_id, expires_at, ends_at, ip_address, user_agent, second_factor)
     VALUES ($1, LEAST(NOW() + make_interval(days => $2), NOW() + make_interval(hours => $6)), NOW() + make_interval(hours => $6), $3, left($4, 400), $5)
     RETURNING id::text AS id, expires_at`,
    [user.id, IDLE_DAYS, info.ipAddress ?? null, info.userAgent ?? null, secondFactor, hours ?? null],
  );
  await client.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
  return issueTokens(client, user, rows[0].id, rows[0].expires_at);
}

/**
 * Exchanges a refresh token for a new pair; null when it is no longer valid.
 *
 * Two people holding copies of one token are found out in one of two ways: a
 * token that was exchanged some time ago comes back, or both use the tokens they
 * got in exchange for the same one. Either way the session ends for both.
 */
export async function refreshSession(refreshToken: string, info: ClientInfo): Promise<IssuedSession | null> {
  const client = await getPgPool().connect();
  try {
    await client.query('BEGIN');
    // First the lock, then the question: only then are tokens used by a parallel renewal visible.
    await client.query(
      'SELECT 1 FROM user_sessions WHERE id = (SELECT session_id FROM refresh_tokens WHERE token_hash = $1) FOR UPDATE',
      [hashSecret(refreshToken)],
    );
    const { rows } = await client.query<UserRow & { session_id: string; reused: boolean }>(
      `SELECT ${USER_COLUMNS}, s.id::text AS session_id,
              COALESCE(t.used_at < clock_timestamp() - make_interval(secs => $2), FALSE)
                OR EXISTS (SELECT 1 FROM refresh_tokens twin
                            WHERE twin.parent_hash = t.parent_hash AND twin.token_hash <> t.token_hash AND twin.used_at IS NOT NULL) AS reused
         FROM refresh_tokens t
         JOIN user_sessions s ON s.id = t.session_id
         JOIN users u ON u.id = s.user_id
        WHERE t.token_hash = $1 AND ${usable('$3')}`,
      [hashSecret(refreshToken), REUSE_GRACE_SECONDS, loadEnv().requireAdminTwoFactor],
    );
    const row = rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return null;
    }
    if (row.reused) {
      await client.query('UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1', [row.session_id]);
      await client.query('COMMIT');
      await logAudit({
        event: 'auth.refresh_reused',
        action: 'revoke',
        endpoint: '/api/auth/refresh',
        method: 'POST',
        user_id: row.id,
        resource: 'user_sessions',
        resource_id: row.session_id,
        status_code: 401,
        ip_address: info.ipAddress,
        user_agent: info.userAgent,
      });
      return null;
    }
    await client.query('UPDATE refresh_tokens SET used_at = COALESCE(used_at, clock_timestamp()) WHERE token_hash = $1', [
      hashSecret(refreshToken),
    ]);
    const updated = await client.query<{ expires_at: Date }>(
      `UPDATE user_sessions
          SET last_used_at = NOW(),
              expires_at = LEAST(NOW() + make_interval(days => $2), created_at + make_interval(days => $3), ends_at),
              ip_address = COALESCE($4, ip_address)
        WHERE id = $1 RETURNING expires_at`,
      [row.session_id, IDLE_DAYS, MAX_DAYS, info.ipAddress ?? null],
    );
    const session = await issueTokens(client, toUser(row), row.session_id, updated.rows[0].expires_at, hashSecret(refreshToken));
    await client.query('COMMIT');
    return session;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Ends the session a refresh token belongs to and says whose it was. Unknown tokens are ignored. */
export async function endSessionOf(refreshToken: string): Promise<string | null> {
  const { rows } = await getPgPool().query<{ user_id: string }>(
    `UPDATE user_sessions s SET revoked_at = NOW()
       FROM refresh_tokens t
      WHERE t.token_hash = $1 AND s.id = t.session_id AND s.revoked_at IS NULL
      RETURNING s.user_id::text AS user_id`,
    [hashSecret(refreshToken)],
  );
  return rows[0]?.user_id ?? null;
}

/** Ends one of the user's own sessions. */
export async function endSession(userId: string, sessionId: string): Promise<void> {
  const { rowCount } = await getPgPool().query(
    'UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL',
    [sessionId, userId],
  );
  if (!rowCount) throw new AppError('Sesi tidak ditemukan', 404);
}

/** The session a sensitive change is made from, locked; null when it has ended meanwhile. */
export async function lockSession(client: Queryable, sessionId: string | undefined): Promise<{ secondFactor: boolean } | null> {
  if (!sessionId) return null;
  const { rows } = await client.query<{ secondFactor: boolean }>(
    `SELECT s.second_factor AS "secondFactor" FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND ${usable('$2')} FOR UPDATE OF s`,
    [sessionId, loadEnv().requireAdminTwoFactor],
  );
  return rows[0] ?? null;
}

/**
 * Ends every session of a user, `except` one if given. Returns how many ended. Call
 * inside a transaction: new sessions start under the same lock, so none slips through.
 */
export async function endAllSessions(client: Queryable, userId: string, except: string | null = null): Promise<number> {
  await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const { rowCount } = await client.query(
    'UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2::uuid',
    [userId, except],
  );
  return rowCount ?? 0;
}

export async function listSessions(userId: string, currentSessionId?: string): Promise<SessionListItem[]> {
  const { rows } = await getPgPool().query<{
    id: string;
    created_at: Date;
    last_used_at: Date;
    ip_address: string | null;
    user_agent: string | null;
  }>(
    `SELECT id::text AS id, created_at, last_used_at, ip_address, user_agent
       FROM user_sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
      ORDER BY last_used_at DESC, id`,
    [userId],
  );
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at.toISOString(),
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    current: row.id === currentSessionId,
  }));
}

/** Removes what no longer serves a purpose. Run daily. */
export async function purgeExpiredCredentials(): Promise<void> {
  const pool = getPgPool();
  await pool.query("DELETE FROM user_sessions WHERE COALESCE(revoked_at, expires_at) < NOW() - INTERVAL '30 days'");
  await pool.query("DELETE FROM password_reset_tokens WHERE expires_at < NOW() - INTERVAL '1 day'");
  await pool.query("DELETE FROM login_attempts WHERE last_failed_at < NOW() - INTERVAL '1 day'");
}
