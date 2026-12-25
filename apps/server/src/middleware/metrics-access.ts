import { timingSafeEqual } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

const digest = (value: string) => Buffer.from(value.padEnd(256, '\0').slice(0, 256));

/**
 * Metrics tell a lot about use and load. With `METRICS_TOKEN` they need it as a
 * bearer token; without it production does not serve them at all.
 */
export function metricsAccess(req: Request, res: Response, next: NextFunction): void {
  const token = process.env.METRICS_TOKEN?.trim();
  if (!token) {
    if (process.env.NODE_ENV !== 'production') return next();
    res.status(404).end();
    return;
  }
  const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
  if (timingSafeEqual(digest(given), digest(token)) && given.length === token.length) return next();
  res.status(401).setHeader('WWW-Authenticate', 'Bearer').end();
}
