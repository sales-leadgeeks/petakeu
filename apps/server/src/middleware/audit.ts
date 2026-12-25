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

  // Signing in, invitations and resets have entries of their own, which say more. And every open tab renews its
  // session every few minutes.
  const hasOwnEntry = /^\/auth\/(?:login|second-factor|oidc\/\w+|refresh|forgot-password|reset-password|invite|accept-invite)$/.test(req.path);
  if (!isMutative || hasOwnEntry) return next();

  res.on('finish', () => {
    // What visitors send changes nothing, and must not fill a table from which nobody can delete.
    if (!req.user || req.user.role === 'public') return;
    const endpoint = req.originalUrl || req.url;

    logAudit({
      event: `${req.method.toLowerCase()}.${endpoint.split('?')[0].replace(/^\/api\/(?:v1\/)?/, '').replace(/\//g, '.')}`,
      action: req.method.toLowerCase(),
      endpoint,
      method: req.method,
      user_id: req.user.sub,
      status_code: res.statusCode,
      ip_address: req.ip,
      user_agent: req.headers['user-agent'],
      details: {
        query: Object.keys(req.query).length > 0 ? req.query : undefined,
      },
    }).catch(() => {
      // Ignore background audit write failures in finish handler
    });
  });

  next();
}
