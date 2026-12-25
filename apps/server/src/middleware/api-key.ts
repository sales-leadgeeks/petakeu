import { identifyApiKey, type ApiKeyIdentity } from '../services/api-key-service';
import { AppError } from '../utils/app-error';

import { rateLimit, unknownKeyLimit } from './rate-limit';

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiPermission } from '../types/integration';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The system that asks, on the integration API. There is no `user` then. */
      apiKey?: ApiKeyIdentity;
    }
  }
}

function identify(req: Request, res: Response, next: NextFunction): void {
  const key = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  (key ? identifyApiKey(key) : Promise.resolve(null)).then((identity) => {
    if (identity) {
      req.apiKey = identity;
      return next();
    }
    void unknownKeyLimit(req, res, (tooMany?: unknown) => {
      if (tooMany) return next(tooMany);
      res.setHeader('WWW-Authenticate', 'Bearer');
      // The same words for each reason: whoever guesses learns nothing.
      next(new AppError(key ? 'Kunci API tidak dikenali, sudah dicabut, atau sudah berakhir' : 'Sertakan kunci API pada header Authorization: Bearer', 401, { code: 'API_KEY_INVALID' }));
    });
  }, next);
}

const keyLimit = rateLimit({ name: 'integration', windowSeconds: 60, limit: (req) => req.apiKey?.requestsPerMinute ?? 1, keyOf: (req) => req.apiKey?.id ?? null });

/** The route is for other systems, which send a key. Each key has its own number of requests per minute. */
export const requireApiKey: RequestHandler[] = [identify, keyLimit];

/** Use after `requireApiKey`. */
export function requirePermission(permission: ApiPermission): RequestHandler {
  return (req, _res, next) => next(req.apiKey?.permissions.includes(permission) ? undefined : new AppError(`Kunci API ini tidak memiliki izin ${permission}`, 403, { code: 'API_KEY_PERMISSION' }));
}
