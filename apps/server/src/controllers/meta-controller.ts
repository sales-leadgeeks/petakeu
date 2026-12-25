import { Request, Response } from 'express';

import { loadEnv } from '../config/env';
import { freshnessService } from '../services/freshness-service';
import { asyncHandler } from '../utils/async-handler';
import { revenueFilter } from '../utils/revenue-request';
import { performHealthChecks, type ComponentHealth, type HealthCheckResult } from '../utils/health';

// Timestamps and an upload id, no rupiah. People with regions of their own hear about those only.
const getFreshness = asyncHandler(async (req: Request, res: Response) => {
  const { publishedOnly, scope } = await revenueFilter(req);
  const data = await freshnessService.getFreshness({ publishedOnly, scope });
  res.json({ data });
});

type PublicComponentHealth = Omit<ComponentHealth, 'details' | 'withoutWorker'>;
type PublicHealthResult = Omit<HealthCheckResult, 'checks'> & { checks: Record<string, PublicComponentHealth> };

/** Drop `details` (query text, versions, bucket names, queue internals) before it reaches the browser. */
function withoutDetails(result: HealthCheckResult): PublicHealthResult {
  const checks: Record<string, PublicComponentHealth> = {};
  for (const [name, check] of Object.entries(result.checks)) {
    checks[name] = {
      status: check.status,
      ...(check.latencyMs === undefined ? {} : { latencyMs: check.latencyMs }),
      // The cause may name hosts and accounts; the log has it.
      ...(check.error === undefined ? {} : { error: check.withoutWorker ? 'Tidak ada worker yang berjalan' : 'Tidak dapat dihubungi' }),
    };
  }
  return { ...result, checks };
}

// Component status for the signed-in app chrome (viewer+). Same checks as `/healthz`, but behind
// auth, `details` stripped, and wrapped in `{ data }` for both 200 and 503.
const getHealth = asyncHandler(async (_req: Request, res: Response) => {
  const result = await performHealthChecks(loadEnv());
  res.status(result.status === 'unhealthy' ? 503 : 200).json({ data: withoutDetails(result) });
});

export const metaController = {
  getFreshness,
  getHealth,
};
