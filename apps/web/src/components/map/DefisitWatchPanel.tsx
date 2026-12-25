import { useMemo } from "react";
import { AlertTriangle, TrendingUp } from "lucide-react";

import { formatNumber } from "../../lib/format";
import { RISK_CATEGORY_LABELS } from "../../lib/labels";
import { cn } from "../../lib/utils";
import { Term } from "../ui/Term";

import { CHIP, PANEL_CARD, PILL_BUTTON, PanelBody, PanelMessage } from "./MapPanel";

import type { useWatchlist } from "../../hooks/useMapPanels";
import type { MapStatus } from "./region-stat";

const ROW_LIMIT = 3;

interface DefisitWatchPanelProps {
  status: MapStatus;
  onRetry: () => void;
  watchlist: ReturnType<typeof useWatchlist>;
  /** Absent for the public, who cannot open the analytics page. */
  onOpenDetails?: () => void;
}

export function DefisitWatchPanel({ status, onRetry, watchlist, onOpenDetails }: DefisitWatchPanelProps) {
  // The server lists the highest risk first.
  const alerts = useMemo(() => (watchlist.data ?? []).filter((item) => item.category === "red" || item.category === "orange"), [watchlist.data]);
  const unreported = useMemo(() => (watchlist.data ?? []).filter((item) => item.category === "unreported").length, [watchlist.data]);

  return (
    <div className={cn(PANEL_CARD, "@container space-y-5")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="ls-icon is-small shrink-0 [--a:#ffe08a] [--b:#ffa94d]" aria-hidden="true"><AlertTriangle className="h-4.5 w-4.5" /></span>
          <h2 className="font-heading text-xl font-bold tracking-tight">DefisitWatch</h2>
          <Term id="irf" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {status === "success" && watchlist.data && (
            <span className={cn(CHIP, alerts.length > 0 && "text-rose-800 dark:text-rose-200")}>
              {alerts.length} peringatan
            </span>
          )}
          {onOpenDetails && (
            <button type="button" onClick={onOpenDetails} className={PILL_BUTTON}>
              <TrendingUp className="h-4 w-4" aria-hidden="true" />
              <span>Lihat Analitik Lengkap</span>
            </button>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <PanelBody status={status} onRetry={onRetry} query={watchlist}>
          {alerts.length === 0 && <PanelMessage>Tidak ada daerah dalam status waspada.</PanelMessage>}
          <div className="grid gap-3 empty:hidden @min-[48rem]:grid-cols-3">
            {alerts.slice(0, ROW_LIMIT).map((item) => (
              <div key={item.regionId} className="ls-well space-y-1 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">{item.regionName}</span>
                  <span className={cn("ls-card ls-pill shrink-0 px-2.5 py-0.5 text-xs font-bold", item.category === "red" ? "text-rose-800 dark:text-rose-200" : "text-amber-800 dark:text-amber-200")}>
                    {RISK_CATEGORY_LABELS[item.category]} · IRF {item.irf}
                  </span>
                </div>
                <p className="text-xs leading-5 text-(--ink)/80">{item.topReason}</p>
              </div>
            ))}
          </div>
          {unreported > 0 && (
            <p className="text-xs text-(--ink)/80" data-testid="watchlist-unreported">
              {formatNumber(unreported)} wilayah {onOpenDetails === undefined ? "belum memiliki data publik" : "belum lapor"} dan tidak dinilai.
            </p>
          )}
        </PanelBody>
      </div>
    </div>
  );
}
