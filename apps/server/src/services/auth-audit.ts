import { logAudit } from './audit-service';

import type { ClientInfo } from '../types/auth';

/** Audit entry about an account's own sign-in, for requests that have no signed-in user yet. */
export function auditAuth(event: string, userId: string | undefined, info: ClientInfo, details?: Record<string, unknown>): Promise<void> {
  return logAudit({
    event: `auth.${event}`,
    action: event,
    endpoint: '/api/auth',
    method: 'POST',
    user_id: userId,
    resource: 'users',
    resource_id: userId,
    ip_address: info.ipAddress,
    user_agent: info.userAgent,
    details,
  });
}
