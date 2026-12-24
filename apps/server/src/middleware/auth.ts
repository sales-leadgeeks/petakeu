import { Request, Response, NextFunction } from 'express';

import { DEV_USER_ID, loadEnv } from '../config/env';
import { authenticateAccessToken } from '../services/session-service';
import { AppError } from '../utils/app-error';

export const ROLES = ['public', 'viewer', 'operator', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** Numeric levels make role checks explicit and keep the hierarchy in one place. */
export const ROLE_HIERARCHY: Readonly<Record<Role, number>> = Object.freeze({
  public: 0,
  viewer: 1,
  operator: 2,
  admin: 3,
});

/** Who is making the request. */
export interface AuthPayload {
  /** The account id, `anonymous` for visitors, or `dev-user` when sign-in is switched off. */
  sub: string;
  email?: string;
  name?: string;
  role?: Role;
  sessionId?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

const VISITOR: Readonly<AuthPayload> = Object.freeze({ sub: 'anonymous', role: 'public' });

/** Everyone is this administrator while AUTH_DISABLED=true, which production refuses. */
export const DEV_USER = Object.freeze({
  sub: DEV_USER_ID,
  email: 'dev@localhost.invalid',
  name: 'Pengembang',
  role: 'admin' as const,
});

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function hasMinimumRole(actualRole: unknown, requiredRole: string): boolean {
  if (!isRole(actualRole) || !isRole(requiredRole)) {
    return false;
  }

  return ROLE_HIERARCHY[actualRole] >= ROLE_HIERARCHY[requiredRole];
}

function assertUserRole(req: Request): Role {
  if (!req.user) {
    throw new AppError('Tidak terautentikasi', 401);
  }

  if (!isRole(req.user.role)) {
    throw new AppError('Peran tidak valid atau tidak ada', 403);
  }

  return req.user.role;
}

/**
 * True when the request must be served without rupiah amounts. Fails closed:
 * a missing user, missing role or unknown role is treated as public.
 */
export function isPublicRole(req: Request): boolean {
  return !hasMinimumRole(req.user?.role, 'viewer');
}

async function identify(req: Request, visitorsAllowed: boolean): Promise<void> {
  if (loadEnv().authDisabled) {
    req.user = { ...DEV_USER };
    return;
  }
  const header = req.headers.authorization;
  if (!header && visitorsAllowed) {
    req.user = { ...VISITOR };
    return;
  }
  const account = header?.startsWith('Bearer ') ? await authenticateAccessToken(header.slice(7)) : null;
  // An expired token is an error on public pages too: the web app then renews it.
  if (!account) throw new AppError('Silakan masuk untuk melanjutkan', 401, { code: 'NOT_SIGNED_IN' });
  const { user, sessionId } = account;
  req.user = { sub: user.id, email: user.email, name: user.name, role: user.role, sessionId };
}

/** The route is for signed-in users. Follow it with `requireRole` where viewers are not enough. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  identify(req, false).then(() => next(), next);
}

/** The route also answers visitors who are not signed in, as role `public`. */
export function allowVisitors(req: Request, _res: Response, next: NextFunction): void {
  identify(req, true).then(() => next(), next);
}

function requireAllowList(roles: readonly string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    let actualRole: Role;
    try {
      actualRole = assertUserRole(req);
    } catch (err) {
      return next(err);
    }

    if (!roles.every(isRole) || !roles.includes(actualRole)) {
      return next(new AppError('Peran Anda tidak memiliki izin untuk tindakan ini', 403));
    }

    next();
  };
}

/**
 * Require a minimum role in the public hierarchy. Existing requireRole('admin')
 * callers therefore keep their original meaning, while lower roles can be
 * used for routes that should also be available to higher roles.
 */
export function requireRole(role: string | readonly string[]) {
  if (typeof role !== 'string') {
    return requireAllowList(role);
  }

  return (req: Request, _res: Response, next: NextFunction): void => {
    let actualRole: Role;
    try {
      actualRole = assertUserRole(req);
    } catch (err) {
      return next(err);
    }

    if (!hasMinimumRole(actualRole, role)) {
      return next(new AppError('Peran Anda tidak memiliki izin untuk tindakan ini', 403));
    }

    next();
  };
}

/** Exact allow-list authorization for routes whose roles are not hierarchical. */
export function requireAnyRole(...roles: Role[]) {
  return requireAllowList(roles);
}

/** Array form for route declarations that build their allow-list dynamically. */
export function requireRoles(roles: readonly Role[]) {
  return requireAllowList(roles);
}

export const allowRoles = requireAnyRole;
