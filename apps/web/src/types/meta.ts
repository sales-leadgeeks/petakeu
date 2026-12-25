/** `GET /meta/freshness` payload. Timestamps are ISO 8601; null when unknown. */
export interface DataFreshness {
  dataAsOf: string | null;
  mvRefreshedAt: string | null;
  lastUploadId: string | null;
  /** The figures are invented. */
  demo?: true;
}

export type SystemHealthStatus = "healthy" | "degraded" | "unhealthy" | "unknown";

/** One component of `GET /meta/health` (mirrors server `ComponentHealth` minus `details`). */
export interface SystemHealthCheck {
  status: "healthy" | "degraded" | "unhealthy";
  latencyMs?: number;
  error?: string;
}

/**
 * `GET /meta/health` payload (`{ data: SystemHealth }` for both 200 and 503). `unknown` means the
 * API could not be reached or answered unexpectedly; `timestamp`/`uptime` are then null.
 */
export interface SystemHealth {
  status: SystemHealthStatus;
  checks: Record<string, SystemHealthCheck>;
  timestamp: string | null;
  uptime: number | null;
}
