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
  updateName,
} from '../services/account-service';
import {
  ACCESS_TOKEN_SECONDS,
  endAllSessions,
  endSession,
  endSessionOf,
  listSessions,
  refreshSession,
} from '../services/session-service';
import { getPgPool } from '../db/postgres';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { logger } from '../utils/logger';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import {
  acceptInviteSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  inviteTokenSchema,
  loginSchema,
  resetPasswordSchema,
  updateMeSchema,
} from '../validators/auth';

import type { Request, Response } from 'express';
import type { ClientInfo, IssuedSession, SignedInSession } from '../types/auth';

const REFRESH_COOKIE = 'petakeu_refresh';
/** The cookie is sent to these endpoints only. */
const COOKIE_PATH = '/api/auth';

function clientInfo(req: Request): ClientInfo {
  return { ipAddress: req.ip, userAgent: req.headers['user-agent'] };
}

/** The signed-in account. Account pages have nothing to change when sign-in is switched off. */
function account(req: Request): { id: string; email: string; sessionId?: string } {
  const user = req.user;
  if (!user?.email || user.sub === DEV_USER.sub) {
    throw new AppError('Fitur akun tidak tersedia karena sistem masuk dimatikan (AUTH_DISABLED)', 409);
  }
  return { id: user.sub, email: user.email, sessionId: user.sessionId };
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: loadEnv().appPublicUrl.startsWith('https://'),
    path: COOKIE_PATH,
  };
}

function readRefreshCookie(req: Request): string | null {
  const pair = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${REFRESH_COOKIE}=`));
  return pair ? pair.slice(REFRESH_COOKIE.length + 1) || null : null;
}

/** Puts the refresh token in its cookie and the rest in the body. */
function respondSignedIn(req: Request, res: Response, session: IssuedSession, status = 200): void {
  const { refreshToken, refreshExpiresAt, ...body } = session;
  // The audit entry of this request names the account.
  req.user = { sub: session.user.id, role: session.user.role };
  res.cookie(REFRESH_COOKIE, refreshToken, { ...cookieOptions(), expires: refreshExpiresAt });
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ data: body satisfies SignedInSession });
}

const options = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: authOptions() });
});

const signIn = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = parseBody(loginSchema, req.body);
  respondSignedIn(req, res, await login(email, password, clientInfo(req)));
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
  const token = readRefreshCookie(req);
  const session = token ? await refreshSession(token, clientInfo(req)) : null;
  if (session) {
    respondSignedIn(req, res, session);
    return;
  }
  if (token) res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.json({ data: null });
});

const signOut = asyncHandler(async (req: Request, res: Response) => {
  const token = readRefreshCookie(req);
  if (token) await endSessionOf(token);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
});

const signOutEverywhere = asyncHandler(async (req: Request, res: Response) => {
  await endAllSessions(getPgPool(), account(req).id);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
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
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
});

const changeOwnPassword = asyncHandler(async (req: Request, res: Response) => {
  const { currentPassword, newPassword } = parseBody(changePasswordSchema, req.body);
  const user = account(req);
  await changePassword(user, user.sessionId, currentPassword, newPassword, clientInfo(req));
  res.status(204).end();
});

/** POST, so that the token does not end up in access logs. */
const showInvite = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await previewInvite(parseBody(inviteTokenSchema, req.body).token) });
});

const accept = asyncHandler(async (req: Request, res: Response) => {
  const { token, name, password } = parseBody(acceptInviteSchema, req.body);
  respondSignedIn(req, res, await acceptInvite(token, name, password, clientInfo(req)), 201);
});

const sessions = asyncHandler(async (req: Request, res: Response) => {
  const user = account(req);
  res.json({ data: await listSessions(user.id, user.sessionId) });
});

const revokeSession = asyncHandler(async (req: Request, res: Response) => {
  await endSession(account(req).id, requestParam(req, 'sessionId'));
  res.status(204).end();
});

const rename = asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await updateName(account(req).id, parseBody(updateMeSchema, req.body).name) });
});

export const authController = {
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
