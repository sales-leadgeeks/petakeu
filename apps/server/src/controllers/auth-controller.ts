import { loadEnv } from '../config/env';
import { DEV_USER } from '../middleware/auth';
import {
  acceptInvite,
  authOptions,
  changePassword,
  login,
  previewInvite,
  requestPasswordReset,
  resetPassword,
  startTwoFactorSetup,
  updateName,
  verifySecondFactor,
} from '../services/account-service';
import { DEVICE_DAYS, deviceName, deviceProof } from '../services/known-devices';
import { OIDC_FLOW_SECONDS, finishOidc, startOidc } from '../services/oidc-service';
import { disable, finishSetup, keepRecoveryCodes, renewRecoveryCodes, twoFactorStatus } from '../services/two-factor-service';
import {
  ACCESS_TOKEN_SECONDS,
  endAllSessions,
  endSession,
  endSessionOf,
  listSessions,
  refreshSession,
} from '../services/session-service';
import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { logger } from '../utils/logger';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { uuidParam } from '../utils/revenue-request';
import {
  acceptInviteSchema,
  changePasswordSchema,
  codeSchema,
  forgotPasswordSchema,
  inviteTokenSchema,
  loginSchema,
  passwordSchema,
  resetPasswordSchema,
  secondFactorSchema,
  ssoAnswerSchema,
  setupCodeSchema,
  updateMeSchema,
} from '../validators/auth';

import type { Request, Response } from 'express';
import type { SignedInAccount } from '../services/account-service';
import type { ClientInfo, IssuedSession, SignInResult, SignedInSession } from '../types/auth';

const REFRESH_COOKIE = 'petakeu_refresh';
/** Only while someone is at the identity provider. */
const SSO_COOKIE = 'petakeu_sso';

function clientInfo(req: Request): ClientInfo {
  return { ipAddress: req.ip, userAgent: req.headers['user-agent'] };
}

/** The signed-in account. Account pages have nothing to change when sign-in is switched off. */
function account(req: Request): SignedInAccount {
  const user = req.user;
  if (!user?.email || user.sub === DEV_USER.sub) {
    throw new AppError('Fitur akun tidak tersedia karena sistem masuk dimatikan (AUTH_DISABLED)', 409);
  }
  return { id: user.sub, email: user.email, sessionId: user.sessionId };
}

/**
 * With https, cookies carry the `__Host-` prefix: browsers then accept them only from
 * this very host, so another site of the same agency cannot plant one here.
 */
const isSecure = () => loadEnv().appPublicUrl.startsWith('https://');
const cookieName = (name: string) => (isSecure() ? `__Host-${name}` : name);
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: isSecure(),
  // The prefix requires this path.
  path: isSecure() ? '/' : '/api/auth',
});

function setCookie(res: Response, name: string, value: string, lifetime: { expires?: Date; maxAge?: number }): void {
  res.cookie(cookieName(name), value, { ...cookieOptions(), ...lifetime });
}

function clearCookie(res: Response, name: string): void {
  res.clearCookie(cookieName(name), cookieOptions());
}

function readCookie(req: Request, name: string): string | null {
  const start = `${cookieName(name)}=`;
  const pair = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(start));
  return pair ? pair.slice(start.length) || null : null;
}

const devicesOf = (req: Request) => (email: string) => readCookie(req, deviceName(email));

/** Puts the refresh token in its cookie and the rest in the body. */
function respondSignedIn(req: Request, res: Response, session: IssuedSession, status = 200, extra: object = {}): void {
  const { refreshToken, refreshExpiresAt, ...body } = session;
  // The audit entry of this request names the account.
  req.user = { sub: session.user.id, role: session.user.role };
  setCookie(res, REFRESH_COOKIE, refreshToken, { expires: refreshExpiresAt });
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ data: { ...(body satisfies SignedInSession), ...extra } });
}

const options = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: authOptions() });
});

/** For answers to a proven password or a fresh account: this browser now belongs to that person. */
async function respondNewSession(req: Request, res: Response, session: IssuedSession, status = 200, extra: object = {}): Promise<void> {
  const previous = readCookie(req, REFRESH_COOKIE);
  if (previous) await endSessionOf(previous);
  const device = await deviceProof(session.user.id);
  setCookie(res, device.name, device.value, { maxAge: DEVICE_DAYS * 86_400_000 });
  respondSignedIn(req, res, session, status, extra);
}

/** The session, or the request for a code that comes before it. */
async function respondSignIn(req: Request, res: Response, result: SignInResult, status = 200): Promise<void> {
  if ('accessToken' in result) return respondNewSession(req, res, result, status);
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ data: result });
}

const signIn = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = parseBody(loginSchema, req.body);
  await respondSignIn(req, res, await login(email, password, clientInfo(req), devicesOf(req)));
});

const secondFactor = asyncHandler(async (req: Request, res: Response) => {
  const { challenge, code } = parseBody(secondFactorSchema, req.body);
  const { session, recoveryCodes } = await verifySecondFactor(challenge, code, clientInfo(req), devicesOf(req));
  await respondNewSession(req, res, session, 200, recoveryCodes ? { recoveryCodes } : {});
});

const startSso = asyncHandler(async (_req: Request, res: Response) => {
  const { url, flow } = await startOidc();
  setCookie(res, SSO_COOKIE, flow, { maxAge: OIDC_FLOW_SECONDS * 1000 });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { url } });
});

const finishSso = asyncHandler(async (req: Request, res: Response) => {
  const { query } = parseBody(ssoAnswerSchema, req.body);
  const flow = readCookie(req, SSO_COOKIE);
  clearCookie(res, SSO_COOKIE);
  await respondSignIn(req, res, await finishOidc(query, flow, clientInfo(req)));
});

const twoFactor = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await twoFactorStatus(account(req).id) });
});

const setUpTwoFactor = asyncHandler(async (req: Request, res: Response) => {
  const { password } = parseBody(passwordSchema, req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: await startTwoFactorSetup(account(req), password, clientInfo(req)) });
});

const enableTwoFactor = asyncHandler(async (req: Request, res: Response) => {
  const user = account(req);
  const { token, code } = parseBody(setupCodeSchema, req.body);
  const recoveryCodes = await finishSetup(user, token, code);
  await auditRequest(req, { event: 'auth.two_factor_enabled', action: 'enable', resource: 'users', resource_id: user.id });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { recoveryCodes } });
});

const disableTwoFactor = asyncHandler(async (req: Request, res: Response) => {
  const user = account(req);
  const { code } = parseBody(codeSchema, req.body);
  await disable(user, code);
  await auditRequest(req, { event: 'auth.two_factor_disabled', action: 'disable', resource: 'users', resource_id: user.id });
  res.status(204).end();
});

const newRecoveryCodes = asyncHandler(async (req: Request, res: Response) => {
  const user = account(req);
  const { code } = parseBody(codeSchema, req.body);
  const recoveryCodes = await renewRecoveryCodes(user, code);
  await auditRequest(req, { event: 'auth.recovery_codes_renewed', action: 'renew', resource: 'users', resource_id: user.id });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { recoveryCodes } });
});

const recoveryCodesKept = asyncHandler(async (req: Request, res: Response) => {
  await keepRecoveryCodes(account(req).id);
  res.status(204).end();
});

/** Answers `null` rather than an error to visitors, for whom not being signed in is normal. */
const refresh = asyncHandler(async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (loadEnv().authDisabled) {
    const data: SignedInSession = {
      accessToken: 'auth-disabled',
      expiresIn: ACCESS_TOKEN_SECONDS,
      user: { id: DEV_USER.sub, email: DEV_USER.email, name: DEV_USER.name, role: DEV_USER.role },
    };
    res.json({ data });
    return;
  }
  const token = readCookie(req, REFRESH_COOKIE);
  const session = token ? await refreshSession(token, clientInfo(req)) : null;
  if (session) {
    respondSignedIn(req, res, session);
    return;
  }
  // The dead cookie stays: clearing it here could remove one that a sign-in has set meanwhile.
  res.json({ data: null });
});

const signOut = asyncHandler(async (req: Request, res: Response) => {
  const token = readCookie(req, REFRESH_COOKIE);
  const userId = token ? await endSessionOf(token) : null;
  if (userId) req.user = { sub: userId, role: 'viewer' };
  clearCookie(res, REFRESH_COOKIE);
  res.status(204).end();
});

const signOutEverywhere = asyncHandler(async (req: Request, res: Response) => {
  await inTransaction((client) => endAllSessions(client, account(req).id));
  clearCookie(res, REFRESH_COOKIE);
  res.status(204).end();
});

const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  const { email } = parseBody(forgotPasswordSchema, req.body);
  res.status(202).json({
    data: { message: 'Jika email terdaftar, tautan untuk mengatur ulang kata sandi akan segera dikirim' },
  });
  requestPasswordReset(email, clientInfo(req)).catch((error: unknown) => {
    logger.error({ err: error }, '[auth] Password reset request failed');
  });
});

const reset = asyncHandler(async (req: Request, res: Response) => {
  const { token, password } = parseBody(resetPasswordSchema, req.body);
  await resetPassword(token, password, clientInfo(req));
  // Perhaps somebody else's, on a shared computer. It must end, not only be forgotten by the browser.
  const previous = readCookie(req, REFRESH_COOKIE);
  if (previous) await endSessionOf(previous);
  clearCookie(res, REFRESH_COOKIE);
  res.status(204).end();
});

const changeOwnPassword = asyncHandler(async (req: Request, res: Response) => {
  const { currentPassword, newPassword } = parseBody(changePasswordSchema, req.body);
  const session = await changePassword(account(req), currentPassword, newPassword, clientInfo(req));
  await respondNewSession(req, res, session);
});

/** POST, so that the token does not end up in access logs. */
const showInvite = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await previewInvite(parseBody(inviteTokenSchema, req.body).token) });
});

const accept = asyncHandler(async (req: Request, res: Response) => {
  const { token, name, password } = parseBody(acceptInviteSchema, req.body);
  await respondSignIn(req, res, await acceptInvite(token, name, password, clientInfo(req)), 201);
});

const sessions = asyncHandler(async (req: Request, res: Response) => {
  const user = account(req);
  res.json({ data: await listSessions(user.id, user.sessionId) });
});

const revokeSession = asyncHandler(async (req: Request, res: Response) => {
  await endSession(account(req).id, uuidParam(requestParam(req, 'sessionId'), 'ID sesi tidak valid'));
  res.status(204).end();
});

const rename = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await updateName(account(req).id, parseBody(updateMeSchema, req.body).name) });
});

export const authController = {
  startSso,
  finishSso,
  secondFactor,
  twoFactor,
  setUpTwoFactor,
  enableTwoFactor,
  disableTwoFactor,
  newRecoveryCodes,
  recoveryCodesKept,
  options,
  signIn,
  refresh,
  signOut,
  signOutEverywhere,
  forgotPassword,
  reset,
  changeOwnPassword,
  showInvite,
  accept,
  sessions,
  revokeSession,
  rename,
};
