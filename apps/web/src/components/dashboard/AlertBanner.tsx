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
      className="ls-card flex flex-col gap-3 p-4 [--r:26px] sm:flex-row sm:items-center sm:justify-between sm:p-5"
      role="status"
      aria-label="Peringatan risiko fiskal"
      data-testid="alert-banner"
    >
      <div className="flex items-start gap-3 sm:gap-4">
        <span className="ls-icon is-fluid shrink-0 [--a:#ffc2b8] [--b:#ff7d86]" aria-hidden="true"><AlertTriangle className="h-5 w-5 sm:h-6 sm:w-6" /></span>
        <div>
          <p className="text-base font-bold text-rose-900 dark:text-rose-100">
            {formatNumber(meta.total)} daerah baru berstatus Merah sejak {formatDate(since)}
          </p>
          <ul className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1" aria-label="Daerah berstatus Merah">
            {unseen.map((alert) => (
              <li key={alert.id}>
                <Link
                  to={`/map?${new URLSearchParams({ period: alert.period, region: alert.regionName }).toString()}`}
                  className="ls-well ls-pill inline-flex items-center px-3 py-1 text-sm font-semibold text-rose-900 dark:text-rose-100"
                  title={alert.reasons.join(", ") || undefined}
                >
                  {alert.regionName}
                </Link>
              </li>
            ))}
            <li>
              <Link to="/alerts?kategori=red" className="inline-flex items-center px-1 py-1 text-sm font-semibold text-rose-900 underline underline-offset-4 dark:text-rose-100">Lihat semua peringatan</Link>
            </li>
          </ul>
        </div>
      </div>
      <button
        type="button"
        onClick={() => markRead.mutate(unseen.map((alert) => alert.id))}
        disabled={markRead.isPending}
        className="ls-card ls-pill ls-lift inline-flex min-h-11 shrink-0 items-center gap-1.5 self-start px-5 text-sm font-semibold disabled:opacity-60 sm:self-center"
      >
        <X className="h-4 w-4" aria-hidden="true" />
        Tandai dibaca
      </button>
    </section>
  );
}
