import { useMemo } from "react";
import { AlertTriangle, TrendingUp } from "lucide-react";

import { formatNumber } from "../../lib/format";
import { RISK_CATEGORY_LABELS } from "../../lib/labels";
import { Term } from "../ui/Term";

import { PANEL_CARD, PanelBody, PanelMessage } from "./MapPanel";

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
    <div className={`${PANEL_CARD} flex flex-col justify-between space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden="true" />
          <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider font-heading dark:text-slate-100">DefisitWatch</h2>
          <Term id="irf" />
        </div>
        {status === "success" && watchlist.data && (
          <span className="shrink-0 whitespace-nowrap text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {alerts.length} peringatan
          </span>
        )}
      </div>

      <div className="space-y-2.5">
        <PanelBody status={status} onRetry={onRetry} query={watchlist}>
          {alerts.length === 0 && <PanelMessage>Tidak ada daerah dalam status waspada.</PanelMessage>}
          {alerts.slice(0, ROW_LIMIT).map((item) => (
            <div key={item.regionId} className="p-3 rounded-2xl bg-slate-50 border border-slate-100 space-y-1 dark:border-slate-800 dark:bg-slate-800/60">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{item.regionName}</span>
                <span
                  className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                    item.category === "red"
                      ? "bg-rose-50 text-rose-700 border-rose-200 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                      : "bg-amber-50 text-amber-800 border-amber-200 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  }`}
                >
                  {RISK_CATEGORY_LABELS[item.category]} · IRF {item.irf}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-tight dark:text-slate-400">{item.topReason}</p>
            </div>
          ))}
          {unreported > 0 && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400" data-testid="watchlist-unreported">
              {formatNumber(unreported)} wilayah {onOpenDetails === undefined ? "belum memiliki data publik" : "belum lapor"} dan tidak dinilai.
            </p>
          )}
        </PanelBody>
      </div>

      {onOpenDetails && (
        <button
          type="button"
          onClick={onOpenDetails}
          className="w-full rounded-full bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 border border-amber-300 py-2.5 px-4 text-xs font-bold transition active:scale-95 flex items-center justify-center gap-2 dark:border-amber-700 dark:text-amber-200"
        >
          <TrendingUp className="h-4 w-4" aria-hidden="true" />
          <span>Lihat Analitik Lengkap</span>
        </button>
      )}
    </div>
  );
}
