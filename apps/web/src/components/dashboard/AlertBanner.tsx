import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, X } from "lucide-react";

import { hasMinimumRouteRole } from "../../config/routes";
import { useRecentAlerts } from "../../hooks/useRecentAlerts";
import { useAuth } from "../../lib/auth";
import { formatDate } from "../../lib/format";

import type { RecentAlert } from "../../types/fiscal";

export const ALERTS_SEEN_AT_KEY = "petakeu.alerts.seen_at";


function readSeenAt(): string | null {
  try {
    return window.localStorage.getItem(ALERTS_SEEN_AT_KEY);
  } catch {
    return null;
  }
}

function writeSeenAt(value: string): void {
  try {
    window.localStorage.setItem(ALERTS_SEEN_AT_KEY, value);
  } catch {
    // Storage blocked: the banner just hides for this session.
  }
}

function timeOf(value: string | null | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** Red alerts created after `seenAt`, newest first, one per region. */
export function selectUnseenRedAlerts(alerts: readonly RecentAlert[] | undefined, seenAt: string | null): RecentAlert[] {
  const seen = timeOf(seenAt);
  const byRegion = new Map<string, RecentAlert>();
  for (const alert of alerts ?? []) {
    if (alert.category !== "red" || timeOf(alert.createdAt) <= seen) continue;
    const existing = byRegion.get(alert.regionId);
    if (!existing || timeOf(alert.createdAt) > timeOf(existing.createdAt)) byRegion.set(alert.regionId, alert);
  }
  return [...byRegion.values()].sort((left, right) => timeOf(right.createdAt) - timeOf(left.createdAt));
}

/**
 * "N daerah baru berstatus Merah" notice on `/map` for viewer+ (never the public
 * role). "Tutup" remembers the newest alert seen, so only later alerts reappear.
 */
export function AlertBanner({ isPublic }: { isPublic: boolean }) {
  const { role } = useAuth();
  const allowed = !isPublic && role !== "public" && hasMinimumRouteRole(role, "viewer");
  const alertsQuery = useRecentAlerts({ enabled: allowed });
  const [seenAt, setSeenAt] = useState<string | null>(() => readSeenAt());

  const unseen = useMemo(() => selectUnseenRedAlerts(alertsQuery.data, seenAt), [alertsQuery.data, seenAt]);

  if (!allowed || unseen.length === 0) return null;

  // "sejak": the oldest of the new alerts.
  const since = unseen[unseen.length - 1]?.createdAt;
  const latest = unseen[0]?.createdAt;

  const dismiss = () => {
    if (!latest) return;
    writeSeenAt(latest);
    setSeenAt(latest);
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-[20px] border border-rose-200 bg-rose-50 p-4 text-rose-900 sm:flex-row sm:items-start sm:justify-between"
      role="status"
      aria-label="Peringatan risiko fiskal"
      data-testid="alert-banner"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
        <div>
          <p className="text-sm font-bold">
            {unseen.length} daerah baru berstatus Merah sejak {formatDate(since)}
          </p>
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="Daerah berstatus Merah">
            {unseen.map((alert) => (
              <li key={alert.id}>
                <Link
                  to={`/map?${new URLSearchParams({ period: alert.period, region: alert.regionName }).toString()}`}
                  className="inline-flex items-center rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100"
                  title={alert.reasons.join(", ") || undefined}
                >
                  {alert.regionName}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="inline-flex shrink-0 items-center gap-1 self-start rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
        Tutup
      </button>
    </section>
  );
}
