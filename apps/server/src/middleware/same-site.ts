import { loadEnv } from '../config/env';
import { AppError } from '../utils/app-error';

import type { NextFunction, Request, Response } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isOwnOrigin(req: Request, origin: string): boolean {
  if (origin === new URL(loadEnv().appPublicUrl).origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false; // "null", sent by sandboxed frames and local files.
  }
}

/**
 * For endpoints that work with the session cookie. Another website may not sign
 * a visitor in or out, not even with a form that opens in a new window. Clients
 * other than browsers send neither header and hold no one's cookies.
 */
export function ownSiteOnly(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) return next();
  const { origin } = req.headers;
  const crossSite = origin !== undefined ? !isOwnOrigin(req, origin) : req.headers['sec-fetch-site'] === 'cross-site';
  if (crossSite) return next(new AppError('Permintaan dari situs lain ditolak', 403, { code: 'CROSS_SITE' }));
  // Forms cannot send JSON, so this also stops what an old browser does not label.
  if (req.headers['content-type'] && !req.is('application/json')) {
    return next(new AppError('Permintaan harus berupa JSON', 415));
  }
  return next();
}
