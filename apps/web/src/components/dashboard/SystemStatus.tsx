import * as Popover from "@radix-ui/react-popover";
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
  healthy: "bg-emerald-500 shadow-[inset_0_1px_1px_rgb(255_255_255/.8),0_0_8px_rgb(var(--glow)/.9)]",
  degraded: "bg-amber-400",
  unhealthy: "bg-red-400",
  unknown: "bg-slate-300"
};

/** What each part does for the reader, in the order in which it matters to them. */
const EFFECT_WHEN_AWAY: Readonly<Record<string, string>> = {
  database: "Angka tidak dapat dimuat atau disimpan.",
  redis: "Unggahan dan laporan baru menunggu.",
  cache: "Halaman terbuka lebih lambat.",
  storage: "Berkas dan laporan tidak dapat diambil.",
  queue: "Unggahan dan laporan menunggu diproses."
};

interface SystemStatusProps {
  /** Dot only (collapsed sidebar). */
  compact?: boolean;
}

/** Live `GET /meta/health` indicator; only queried for viewer+ outside public mode. */
export function SystemStatus({ compact = false }: SystemStatusProps) {
  const { role } = useAuth();
  const enabled = !appConfig.publicMode && hasMinimumRouteRole(role, "viewer");
  const healthQuery = useSystemHealth({ enabled });
  const health = enabled ? healthQuery.data : undefined;
  const status: SystemHealthStatus = health?.status ?? "unknown";
  const label = SYSTEM_STATUS_LABELS[status];
  const checks = Object.entries(health?.checks ?? {});

  return (
    <Popover.Root>
      {compact ? (
        <Popover.Trigger
          aria-label={`${label}. Lihat detail`}
          data-testid="system-health"
          data-status={status}
          className="ls-card ls-pill mx-auto flex h-11 w-11 items-center justify-center"
        >
          <span className={classNames("h-2.5 w-2.5 rounded-full", DOT_CLASSES[status])} aria-hidden="true" />
        </Popover.Trigger>
      ) : (
        <div className="space-y-3">
          <div role="status" data-testid="system-health" data-status={status} className="flex items-center gap-2 text-sm font-bold">
            <span className={classNames("h-2.5 w-2.5 shrink-0 rounded-full", DOT_CLASSES[status])} aria-hidden="true" />
            <span>{label}</span>
          </div>
          <Popover.Trigger className="ls-card ls-pill flex min-h-11 w-full items-center justify-center gap-2 px-4 text-sm font-semibold">
            <Activity className="h-4 w-4" aria-hidden="true" />
            <span>Lihat detail</span>
          </Popover.Trigger>
        </div>
      )}
      <Popover.Portal>
        <Popover.Content
          side={compact ? "right" : "top"}
          align={compact ? "end" : "start"}
          sideOffset={8}
          collisionPadding={12}
          aria-label="Kesehatan sistem"
          className="z-[1100] w-[min(20rem,calc(100vw-1.5rem))] ls-card p-5 text-sm text-(--ink)/85 [--r:24px]"
        >
          <p className="font-heading text-lg font-bold text-(--ink)">{label}</p>
          {checks.length === 0 ? (
            <p className="mt-1">Server belum menjawab. Status diperiksa lagi dengan sendirinya.</p>
          ) : (
            <ul className="mt-2 divide-y divide-(--ink)/10">
              {checks.map(([name, check]) => (
                <li key={name} className="flex items-start gap-2 py-2">
                  <span className={classNames("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", DOT_CLASSES[check.status])} aria-hidden="true" />
                  <span>
                    <span className="font-semibold">{CHECK_NAMES[name] ?? name}</span>: {CHECK_STATUS_LABELS[check.status]}
                    {check.latencyMs !== undefined && ` (${Math.round(check.latencyMs)} ms)`}
                    {check.status !== "healthy" && EFFECT_WHEN_AWAY[name] && <span className="block text-xs text-(--ink)/80">{EFFECT_WHEN_AWAY[name]}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
