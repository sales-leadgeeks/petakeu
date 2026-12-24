import { Activity, RefreshCcw } from "lucide-react";

import { formatNumber } from "../../lib/format";
import { formatUpdatedAt } from "../analytics/analytics-utils";

import type { ChoroplethResponse } from "../../types/geo";

interface DataStatusPanelProps {
  periodLabel: string;
  /** Undefined while the map has no data to describe. */
  totals: ChoroplethResponse["metadata"]["totals"] | undefined;
  dataUpdatedAt: number;
  onReload: () => void;
}

const ROW = "flex justify-between items-center gap-2 text-xs border-b border-emerald-700/60 pb-1.5 last:border-b-0 last:pb-0";
const VALUE = "font-bold text-white font-['JetBrains_Mono'] text-right";

export function DataStatusPanel({ periodLabel, totals, dataUpdatedAt, onReload }: DataStatusPanelProps) {
  return (
    <div className="relative overflow-hidden rounded-[24px] bg-brand-primary p-5 text-white shadow-md flex flex-col justify-between space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-emerald-100/90">Status Data</h2>
        <Activity className="h-4 w-4 text-emerald-300" aria-hidden="true" />
      </div>
      <dl className="space-y-2">
        <div className={ROW}>
          <dt className="text-emerald-200">Periode</dt>
          <dd className={VALUE}>{periodLabel}</dd>
        </div>
        <div className={ROW}>
          <dt className="text-emerald-200">Daerah melapor</dt>
          <dd className={VALUE}>{totals ? `${formatNumber(totals.reportedRegencies)}/${formatNumber(totals.expectedRegencies)}` : "—"}</dd>
        </div>
        {totals?.unpublishedRegions !== undefined && (
          <div className={ROW}>
            <dt className="text-emerald-200">Belum dipublikasikan</dt>
            <dd className={VALUE} data-testid="unpublished-count">{formatNumber(totals.unpublishedRegions)}</dd>
          </div>
        )}
        <div className={ROW}>
          <dt className="text-emerald-200">Dimuat</dt>
          <dd className={VALUE}>{dataUpdatedAt > 0 ? formatUpdatedAt(new Date(dataUpdatedAt).toISOString()) : "—"}</dd>
        </div>
      </dl>
      <button
        type="button"
        onClick={onReload}
        className="w-full rounded-xl bg-white/10 hover:bg-white/20 py-2 px-3 text-center text-xs font-bold text-white transition active:scale-95 flex items-center justify-center gap-1.5"
      >
        <RefreshCcw className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
        <span>Muat ulang data</span>
      </button>
    </div>
  );
}
