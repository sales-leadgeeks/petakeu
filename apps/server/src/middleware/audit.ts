import { Request, Response, NextFunction } from 'express';

import { logAudit } from '../services/audit-service';

export function auditMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Automatically audit mutative HTTP methods (POST, PUT, PATCH, DELETE)
  // Reading a message or an alert is nobody's business but the reader's, and a page that breaks is nobody's act.
  if (/\/(?:notifications|alerts)\/read$/.test(req.path) || req.path === '/client-errors') return next();
  const isMutative = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());

  // Every open tab renews its session every few minutes; failures are audited where they happen.
  if (!isMutative || req.path === '/auth/refresh') {
    return next();
  }

  res.on('finish', () => {
    const userAgent = req.headers['user-agent'] || '';
    const endpoint = req.originalUrl || req.url;

    logAudit({
      event: `${req.method.toLowerCase()}.${endpoint.split('?')[0].replace(/^\/api\/v1\//, '').replace(/\//g, '.')}`,
      action: req.method.toLowerCase(),
      endpoint,
      method: req.method,
      user_id: req.user?.role === 'public' ? undefined : req.user?.sub,
      status_code: res.statusCode,
      ip_address: req.ip,
      user_agent: userAgent,
      details: {
        query: Object.keys(req.query).length > 0 ? req.query : undefined,
      },
    }).catch(() => {
      // Ignore background audit write failures in finish handler
    });
  });

  next();
}
