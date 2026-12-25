import classNames from "clsx";
import { Activity } from "lucide-react";

import { appConfig } from "../../config/app";
import { hasMinimumRouteRole } from "../../config/routes";
import { useSystemHealth } from "../../hooks/useSystemHealth";
import { useAuth } from "../../lib/auth";

import type { SystemHealth, SystemHealthCheck, SystemHealthStatus } from "../../types/meta";

export const SYSTEM_STATUS_LABELS: Readonly<Record<SystemHealthStatus, string>> = {
  healthy: "Sistem normal",
  degraded: "Sistem terdegradasi",
  unhealthy: "Sistem bermasalah",
  unknown: "Status tidak diketahui"
};

const CHECK_STATUS_LABELS: Readonly<Record<SystemHealthCheck["status"], string>> = {
  healthy: "normal",
  degraded: "terdegradasi",
  unhealthy: "bermasalah"
};

const CHECK_NAMES: Readonly<Record<string, string>> = {
  database: "Basis data",
  redis: "Redis",
  cache: "Tembolok",
  storage: "Penyimpanan",
  queue: "Antrean pekerjaan"
};

const DOT_CLASSES: Readonly<Record<SystemHealthStatus, string>> = {
  healthy: "bg-emerald-400",
  degraded: "bg-amber-400",
  unhealthy: "bg-red-400",
  unknown: "bg-slate-300"
};

/** One line per component check, e.g. "Basis data: normal (4 ms)". */
export function describeSystemHealth(health: SystemHealth | undefined): string {
  const status = health?.status ?? "unknown";
  const lines = [SYSTEM_STATUS_LABELS[status]];
  for (const [name, check] of Object.entries(health?.checks ?? {})) {
    const latency = check.latencyMs === undefined ? "" : ` (${Math.round(check.latencyMs)} ms)`;
    lines.push(`${CHECK_NAMES[name] ?? name}: ${CHECK_STATUS_LABELS[check.status]}${latency}`);
  }
  return lines.join("\n");
}

interface SystemStatusProps {
  /** Opens the About page, which explains each component. */
  onShowDetails: () => void;
  /** Dot only (collapsed sidebar). */
  compact?: boolean;
}

/** Live `GET /meta/health` indicator; only queried for viewer+ outside public mode. */
export function SystemStatus({ onShowDetails, compact = false }: SystemStatusProps) {
  const { role } = useAuth();
  const enabled = !appConfig.publicMode && hasMinimumRouteRole(role, "viewer");
  const healthQuery = useSystemHealth({ enabled });
  const health = enabled ? healthQuery.data : undefined;
  const status: SystemHealthStatus = health?.status ?? "unknown";
  const label = SYSTEM_STATUS_LABELS[status];
  const title = describeSystemHealth(health);

  if (compact) {
    return (
      <button
        type="button"
        onClick={onShowDetails}
        title={title}
        aria-label={`${label}. Lihat detail`}
        data-testid="system-health"
        data-status={status}
        className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
      >
        <span className={classNames("h-2.5 w-2.5 rounded-full", DOT_CLASSES[status])} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="space-y-3">
      <div
        role="status"
        title={title}
        data-testid="system-health"
        data-status={status}
        className="flex items-center gap-2 text-xs font-bold"
      >
        <span className={classNames("h-2.5 w-2.5 shrink-0 rounded-full", DOT_CLASSES[status])} aria-hidden="true" />
        <span>{label}</span>
      </div>
      <button
        type="button"
        onClick={onShowDetails}
        className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-secondary px-3 py-2 text-center text-xs font-bold text-white shadow-xs transition hover:bg-emerald-800 active:scale-95 dark:hover:bg-emerald-700"
      >
        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Lihat detail</span>
      </button>
    </div>
  );
}
