import { Activity, RefreshCcw } from "lucide-react";

import { formatNumber } from "../../lib/format";
import { formatUpdatedAt } from "../analytics/analytics-utils";

import { PILL_BUTTON } from "./MapPanel";

import type { ChoroplethResponse } from "../../types/geo";

interface DataStatusPanelProps {
  periodLabel: string;
  /** Undefined while the map has no data to describe. */
  totals: ChoroplethResponse["metadata"]["totals"] | undefined;
  dataUpdatedAt: number;
  onReload: () => void;
}

/** Where the figures above come from, in one line under the map. */
export function DataStatusPanel({ periodLabel, totals, dataUpdatedAt, onReload }: DataStatusPanelProps) {
  return (
    <section aria-labelledby="data-status-heading" className="ls-well flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4 [--r:38px] sm:px-7">
      <div className="flex items-center gap-3">
        <span className="ls-icon is-small shrink-0 [--a:#bfe9ff] [--b:#5cc3f0]" aria-hidden="true"><Activity className="h-4.5 w-4.5" /></span>
        <h2 id="data-status-heading" className="font-heading text-lg font-bold">Status Data</h2>
      </div>
      <dl className="grid flex-1 basis-72 grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-9">
        <Fact label="Periode">{periodLabel}</Fact>
        <Fact label="Daerah melapor">{totals ? `${formatNumber(totals.reportedRegencies)}/${formatNumber(totals.expectedRegencies)}` : "—"}</Fact>
        {totals?.unpublishedRegions !== undefined && <Fact label="Belum dipublikasikan" testId="unpublished-count">{formatNumber(totals.unpublishedRegions)}</Fact>}
        <Fact label="Dimuat">{dataUpdatedAt > 0 ? formatUpdatedAt(new Date(dataUpdatedAt).toISOString()) : "—"}</Fact>
      </dl>
      <button type="button" onClick={onReload} className={PILL_BUTTON}>
        <RefreshCcw className="h-4 w-4" aria-hidden="true" />
        <span>Muat ulang data</span>
      </button>
    </section>
  );
}

function Fact({ label, testId, children }: { label: string; testId?: string; children: string }) {
  return (
    <div>
      <dt className="text-xs text-(--ink)/80">{label}</dt>
      <dd className="text-sm font-bold tabular-nums" data-testid={testId}>{children}</dd>
    </div>
  );
}
