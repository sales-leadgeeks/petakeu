import { Link } from "react-router-dom";
import { AlertTriangle, X } from "lucide-react";

import { hasMinimumRouteRole } from "../../config/routes";
import { useAlerts, useMarkAlertsRead } from "../../hooks/useAlerts";
import { useAuth } from "../../lib/auth";
import { formatDate, formatNumber } from "../../lib/format";

/** Red alerts that this person has not read yet, on `/map` for everyone who is signed in. */
export function AlertBanner({ isPublic }: { isPublic: boolean }) {
  const { role } = useAuth();
  const allowed = !isPublic && role !== "public" && hasMinimumRouteRole(role, "viewer");
  const alerts = useAlerts({ status: "open", category: "red", unread: true }, { enabled: allowed });
  const markRead = useMarkAlertsRead();
  const { data: unseen = [], meta } = alerts.data ?? {};
  if (!allowed || !meta || unseen.length === 0) return null;
  // "sejak": the oldest of the new alerts.
  const since = unseen[unseen.length - 1].createdAt;

  return (
    <section
      className="flex flex-col gap-3 rounded-[20px] border border-rose-200 bg-rose-50 p-4 text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-100 sm:flex-row sm:items-start sm:justify-between"
      role="status"
      aria-label="Peringatan risiko fiskal"
      data-testid="alert-banner"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
        <div>
          <p className="text-sm font-bold">
            {formatNumber(meta.total)} daerah baru berstatus Merah sejak {formatDate(since)}
          </p>
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="Daerah berstatus Merah">
            {unseen.map((alert) => (
              <li key={alert.id}>
                <Link
                  to={`/map?${new URLSearchParams({ period: alert.period, region: alert.regionName }).toString()}`}
                  className="inline-flex items-center rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:border-rose-800 dark:bg-transparent dark:text-rose-200 dark:hover:bg-rose-900/50"
                  title={alert.reasons.join(", ") || undefined}
                >
                  {alert.regionName}
                </Link>
              </li>
            ))}
            <li>
              <Link to="/alerts?kategori=red" className="inline-flex items-center px-1 py-1 text-xs font-bold text-rose-800 underline dark:text-rose-200 underline-offset-2">Lihat semua peringatan</Link>
            </li>
          </ul>
        </div>
      </div>
      <button
        type="button"
        onClick={() => markRead.mutate(unseen.map((alert) => alert.id))}
        disabled={markRead.isPending}
        className="inline-flex shrink-0 items-center gap-1 self-start rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:border-rose-800 dark:bg-transparent dark:text-rose-200 dark:hover:bg-rose-900/50"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
        Tandai dibaca
      </button>
    </section>
  );
}
