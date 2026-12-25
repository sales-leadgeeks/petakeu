import * as client from 'openid-client';

import { loadEnv } from '../config/env';
import { loadOidcConfig } from '../config/oidc';
import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';
import { logger } from '../utils/logger';

import { takeInviteFor } from './account-service';
import { logAudit } from './audit-service';
import { sendMail } from './mailer';
import { displayName, isAllowedDomain, provedSecondFactor, provenEmail, regionCodesFrom, roleFrom } from './oidc-claims';
import { endAllSessions, readPurposeToken, signPurposeToken } from './session-service';
import { continueSignIn } from './two-factor-service';
import { changeAccess, getUser, replaceRegions } from './user-service';

import type { PoolClient } from 'pg';
import type { OidcConfig } from '../config/oidc';
import type { ClientInfo, SignInResult } from '../types/auth';
import type { ManagedUser } from '../types/user';
import type { Claims } from './oidc-claims';

/**
 * Sign-in through the agency's identity provider: authorization code with PKCE,
 * state and nonce. The provider sends people to `/login/sso` of the web app,
 * which hands the answer to `finishOidc`. No token of the provider is kept.
 */

const FLOW_PURPOSE = 'oidc';
export const OIDC_FLOW_SECONDS = 10 * 60;
const DISCOVERY_MS = 60 * 60 * 1000;
const PROVIDER_TIMEOUT_SECONDS = 10;
/** Recorded as the author of access that follows from the provider's claims. */
export const SSO_ACTOR = 'system:sso';

function requireConfig(): OidcConfig {
  const config = loadOidcConfig();
  if (!config) throw new AppError('Masuk dengan akun instansi belum tersedia', 404);
  return config;
}

const redirectUri = () => `${loadEnv().appPublicUrl}/login/sso`;

let discovered: { key: string; at: number; provider: Promise<client.Configuration> } | null = null;

/** The provider's endpoints and keys, read again every hour and after a failure. */
function provider(config: OidcConfig): Promise<client.Configuration> {
  const key = [config.issuer.href, config.clientId, config.clientSecret].join(' ');
  if (discovered?.key !== key || Date.now() - discovered.at > DISCOVERY_MS) {
    const found = client.discovery(config.issuer, config.clientId, config.clientSecret, undefined, {
      timeout: PROVIDER_TIMEOUT_SECONDS,
      // Only for a provider on the developer's machine: production refuses http.
      execute: config.issuer.protocol === 'http:' ? [client.allowInsecureRequests] : [],
    });
    discovered = { key, at: Date.now(), provider: found };
    found.catch(() => {
      if (discovered?.provider === found) discovered = null;
    });
  }
  return discovered.provider;
}

const unavailable = (config: OidcConfig) =>
  new AppError(`Tidak dapat masuk melalui ${config.label} saat ini. Coba lagi sebentar`, 502, { code: 'SSO_FAILED' });
const refused = (message: string, code: string) => new AppError(message, 403, { code });

/** The address to send the visitor to, and what must come back with them, for an HttpOnly cookie. */
export async function startOidc(): Promise<{ url: string; flow: string }> {
  const config = requireConfig();
  const [verifier, state, nonce] = [client.randomPKCECodeVerifier(), client.randomState(), client.randomNonce()];
  const found = await provider(config).catch((err: unknown) => {
    logger.error({ err }, 'OIDC discovery failed');
    throw unavailable(config);
  });
  const url = client.buildAuthorizationUrl(found, {
    redirect_uri: redirectUri(),
    scope: config.scopes,
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state,
    nonce,
  });
  return { url: url.href, flow: signPurposeToken(FLOW_PURPOSE, state, OIDC_FLOW_SECONDS, { verifier, nonce }) };
}

/** Exchanges the provider's answer for what it says about the person. */
async function claimsFrom(config: OidcConfig, query: string, flowToken: string | null): Promise<Claims & { sub: string }> {
  const flow = flowToken ? readPurposeToken(FLOW_PURPOSE, flowToken) : null;
  if (!flow) throw new AppError('Waktu untuk masuk habis. Mulai lagi', 401, { code: 'SSO_EXPIRED' });
  const answer = new URL(redirectUri());
  answer.search = query;
  try {
    const found = await provider(config);
    const tokens = await client.authorizationCodeGrant(found, answer, {
      expectedState: flow.subject,
      expectedNonce: String(flow.claims.nonce),
      pkceCodeVerifier: String(flow.claims.verifier),
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims) throw new Error('No ID token');
    const more = found.serverMetadata().userinfo_endpoint ? await client.fetchUserInfo(found, tokens.access_token, claims.sub) : {};
    // The signed token wins where both say something.
    return { ...more, ...claims };
  } catch (err) {
    if (err instanceof client.AuthorizationResponseError && err.error === 'access_denied') {
      throw refused(`Anda membatalkan masuk, atau ${config.label} menolaknya`, 'SSO_DENIED');
    }
    logger.warn({ err }, 'OIDC sign-in failed');
    throw unavailable(config);
  }
}

interface Resolved {
  userId: string;
  created: boolean;
  linked: boolean;
}

/** The account of this person: known by the provider's id, else by proven address, else a new one. */
async function resolveAccount(db: PoolClient, config: OidcConfig, issuer: string, claims: Claims & { sub: string }): Promise<Resolved> {
  // Two tabs of a new person must not both create the account.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`petakeu:sso:${issuer}:${claims.sub}`]);
  const known = await db.query<{ user_id: string }>(
    'UPDATE user_identities SET last_used_at = NOW() WHERE issuer = $1 AND subject = $2 RETURNING user_id::text AS user_id',
    [issuer, claims.sub],
  );
  if (known.rows[0]) return { userId: known.rows[0].user_id, created: false, linked: false };

  const email = provenEmail(claims, config);
  if (!email) throw refused(`Alamat email Anda belum terverifikasi di ${config.label}. Hubungi admin instansi Anda`, 'SSO_NO_EMAIL');
  if (!isAllowedDomain(email, config)) throw refused('Alamat email Anda tidak termasuk instansi yang memakai Petakeu', 'SSO_DOMAIN');

  const existing = await db.query<{ id: string; taken: boolean }>(
    `SELECT u.id::text AS id, EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id AND i.issuer = $2) AS taken
       FROM users u WHERE u.email = $1`,
    [email, issuer],
  );
  let userId = existing.rows[0]?.id;
  if (existing.rows[0]?.taken) {
    // The address has passed to someone else at the provider.
    throw refused('Alamat email ini terhubung dengan orang lain di Petakeu. Hubungi admin', 'SSO_OTHER_PERSON');
  }
  if (!userId) {
    const invite = await takeInviteFor(db, email);
    // Where the provider decides roles it decides them alone: an invitation would count for this one time only.
    const fromProvider = roleFrom(claims, config);
    const role = fromProvider === undefined ? (invite?.role ?? config.defaultRole) : fromProvider;
    if (!role) throw refused('Akun Anda belum diberi akses ke Petakeu. Hubungi admin', 'SSO_NO_ROLE');
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO users (email, name, role, created_by) VALUES ($1, $2, $3, $4) RETURNING id::text AS id`,
      [email, displayName(claims, email), role, invite?.createdBy ?? SSO_ACTOR],
    );
    userId = inserted.rows[0].id;
    if (invite) await replaceRegions(db, userId, invite.regionIds, invite.createdBy);
  }
  await db.query('INSERT INTO user_identities (issuer, subject, user_id) VALUES ($1, $2, $3)', [issuer, claims.sub, userId]);
  return { userId, created: !existing.rows[0], linked: Boolean(existing.rows[0]) };
}

async function regionIdsOf(db: PoolClient, codes: string[] | 'all'): Promise<string[]> {
  if (codes === 'all') return [];
  const { rows } = await db.query<{ id: string }>('SELECT id::text AS id FROM regions WHERE code_bps = ANY($1::text[])', [codes]);
  // An account without regions may work on all of them, so an empty answer must not become one.
  if (rows.length === 0) throw refused('Wilayah kerja Anda belum diatur di penyedia identitas. Hubungi admin instansi Anda', 'SSO_NO_REGION');
  return rows.map((row) => row.id);
}

/** Applies role and regions where the provider decides them. Returns null when nothing changed. */
async function applyAccess(db: PoolClient, config: OidcConfig, claims: Claims, userId: string) {
  const before = await getUser(userId, db);
  const fromProvider = roleFrom(claims, config);
  const noRole = () => refused('Akun Anda belum diberi akses ke Petakeu. Hubungi admin', 'SSO_NO_ROLE');
  if (fromProvider === null && before.role !== 'admin') throw noRole();
  const wanted = fromProvider === null ? 'viewer' : fromProvider;
  let keptLastAdmin = false;
  if (wanted && wanted !== before.role) {
    // The provider may not leave Petakeu without an administrator, neither by another role nor by none.
    keptLastAdmin = !(await changeAccess(db, before, { role: wanted, disabled: before.disabled }));
    if (fromProvider === null && !keptLastAdmin) throw noRole();
  }
  const codes = regionCodesFrom(claims, config);
  const role = keptLastAdmin ? before.role : (wanted ?? before.role);
  if (codes && role !== 'admin') {
    const regionIds = (await regionIdsOf(db, codes)).sort();
    const current = before.regions.map((region) => region.regionId).sort();
    if (regionIds.join() !== current.join()) await replaceRegions(db, userId, regionIds, SSO_ACTOR);
  }
  const after = await getUser(userId, db);
  const access = (user: ManagedUser) => ({ role: user.role, regionIds: user.regions.map((region) => region.regionId).sort() });
  const changed = JSON.stringify(access(before)) !== JSON.stringify(access(after));
  return changed || keptLastAdmin ? { before: access(before), after: access(after), keptLastAdmin } : null;
}

export async function finishOidc(query: string, flowToken: string | null, info: ClientInfo): Promise<SignInResult> {
  const config = requireConfig();
  const claims = await claimsFrom(config, query, flowToken);
  // From the provider's own metadata, checked against the token: a trailing slash in the setting makes no difference.
  const issuer = String(claims.iss);

  const outcome = await inTransaction(async (db) => {
    const account = await resolveAccount(db, config, issuer, claims);
    const { rows } = await db.query<{ disabled: boolean }>('SELECT disabled_at IS NOT NULL AS disabled FROM users WHERE id = $1', [account.userId]);
    if (rows[0]?.disabled) return { ...account, disabled: true as const };
    // Sessions that began with a password would go on for weeks without the provider.
    if (account.linked && !config.allowPasswords) await endAllSessions(db, account.userId);
    const access = await applyAccess(db, config, claims, account.userId);
    const result = await continueSignIn(db, account.userId, info, {
      secondFactorShown: provedSecondFactor(claims, config),
      sessionHours: config.sessionHours,
    });
    return { ...account, disabled: false as const, access, result };
  });

  const audit = (event: string, details?: Record<string, unknown>) =>
    logAudit({
      event: `auth.${event}`, action: event, endpoint: '/api/auth/oidc/finish', method: 'POST', user_id: outcome.userId,
      resource: 'users', resource_id: outcome.userId, ip_address: info.ipAddress, user_agent: info.userAgent, details,
    });
  if (outcome.disabled) {
    await audit('login_refused', { reason: 'disabled', method: 'sso' });
    throw new AppError('Akun Anda dinonaktifkan. Hubungi admin', 403, { code: 'ACCOUNT_DISABLED' });
  }
  if (outcome.created) await audit('sso_account_created');
  if (outcome.linked) {
    await audit('sso_linked');
    const { email, name } = await getUser(outcome.userId);
    void sendMail({
      to: email,
      subject: 'Akun Anda terhubung dengan akun instansi',
      paragraphs: [
        `Halo ${name},`,
        `Mulai sekarang Anda masuk ke Petakeu dengan ${config.label}. ${config.allowPasswords ? 'Kata sandi Petakeu Anda tetap berlaku.' : 'Kata sandi Petakeu Anda tidak berlaku lagi, dan sesi di perangkat lain diakhiri.'}`,
        'Jika bukan Anda yang melakukannya, segera hubungi admin Petakeu.',
      ],
    });
  }
  if (outcome.access) await audit('sso_access_changed', outcome.access);
  if ('accessToken' in outcome.result) await audit('login', { method: 'sso' });
  return outcome.result;
}
