import { Request } from 'express';

import { getRequestId } from '../middleware/request-context';
import { logAudit, type AuditEntryInput } from '../services/audit-service';

/** Who did what from where, taken from the request itself. */
export function auditContext(req: Request): Pick<AuditEntryInput, 'endpoint' | 'method' | 'user_id' | 'request_id' | 'ip_address' | 'user_agent'> {
  return {
    endpoint: req.originalUrl || req.url,
    method: req.method,
    user_id: req.user?.sub,
    request_id: getRequestId(req),
    ip_address: req.ip ?? req.socket?.remoteAddress ?? undefined,
    user_agent: req.headers['user-agent'],
  };
}

export async function auditRequest(
  req: Request,
  entry: Pick<AuditEntryInput, 'event' | 'action' | 'resource' | 'resource_id' | 'details'> & { status_code?: number },
): Promise<void> {
  await logAudit({ status_code: 200, ...auditContext(req), ...entry });
}
