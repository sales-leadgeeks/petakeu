import { useMemo } from "react";

import { COMPARISON_LABELS } from "../../lib/comparison";
import { sortRows, useSortState } from "../../lib/table";
import { ChangeValue } from "../ui/ChangeValue";
import { SortableHeader } from "../ui/SortableHeader";
import { formatAmountFull, formatPercent } from "../analytics/analytics-utils";

import { PANEL_CARD, PanelBody, PanelMessage } from "./MapPanel";

import type { useAnalytics } from "../../hooks/useAnalytics";
import type { AnalyticsRegionMetric } from "../../types/analytics";
import type { Comparison } from "../../types/comparison";
import type { MapStatus } from "./region-stat";

const ROW_LIMIT = 5;

type Row = AnalyticsRegionMetric & { rank: number; comparison: Comparison | undefined };
type SortKey = "rank" | "name" | "target" | "actual" | "achievement" | "change";

const SORT_VALUES: Record<SortKey, (row: Row) => string | number | null> = {
  rank: (row) => row.rank,
  name: (row) => row.regionName,
  target: (row) => row.target,
  actual: (row) => row.grossAmount,
  achievement: (row) => row.achievementPercentage,
  change: (row) => row.comparison?.percentage ?? null
};

interface FiscalRankingPanelProps {
  status: MapStatus;
  onRetry: () => void;
  analytics: ReturnType<typeof useAnalytics>;
  periodLabel: string;
}

/** The regions with the largest gross revenue, next to their targets. */
export function FiscalRankingPanel({ status, onRetry, analytics, periodLabel }: FiscalRankingPanelProps) {
  const rows = useMemo<Row[]>(
    () =>
      (analytics.data?.targetVsActual.regions ?? [])
        .filter((region) => region.grossAmount !== null)
        .slice(0, ROW_LIMIT)
        .map((region, index) => ({ ...region, rank: index + 1, comparison: analytics.data?.comparison.regions.find((item) => item.regionId === region.regionId) })),
    [analytics.data]
  );
  const { sort, toggleSort } = useSortState<SortKey>();
  const sorted = useMemo(() => sortRows(rows, sort.key, sort.dir, (row, key) => SORT_VALUES[key](row)), [rows, sort.key, sort.dir]);

  return (
    <div className={`${PANEL_CARD} space-y-4`}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 font-heading dark:text-slate-100">Peringkat Realisasi Penerimaan (FiscalView)</h2>
          <p className="text-xs text-slate-500 font-medium dark:text-slate-400">Realisasi bruto dan target per kabupaten/kota, {periodLabel}.</p>
        </div>
        <span className="shrink-0 text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
          {ROW_LIMIT} Daerah Teratas
        </span>
      </div>

      <PanelBody status={status} onRetry={onRetry} query={analytics}>
        {rows.length === 0 ? (
          <PanelMessage>Belum ada wilayah yang melapor.</PanelMessage>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} aria-label="Tabel peringkat realisasi terhadap target">
            <table className="w-full text-left text-xs font-medium text-slate-600 dark:text-slate-300">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-y border-slate-100 dark:border-slate-800 dark:bg-slate-800 dark:text-slate-400">
                <tr>
                  <SortableHeader label="Peringkat" sortKey="rank" sort={sort} onSort={toggleSort} className="px-3 py-2.5" />
                  <SortableHeader label="Daerah" sortKey="name" sort={sort} onSort={toggleSort} className="px-3 py-2.5" />
                  <SortableHeader label="Target (Rp)" sortKey="target" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-2.5" />
                  <SortableHeader label="Realisasi (Rp)" sortKey="actual" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-2.5" />
                  <SortableHeader label="% Capai" sortKey="achievement" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-2.5" />
                  <SortableHeader label={COMPARISON_LABELS[analytics.data?.comparison.mode ?? "yoy"].short} sortKey="change" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sorted.map((row) => (
                  <tr key={row.regionId} className="hover:bg-slate-50/80 transition dark:hover:bg-slate-800/60">
                    <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-slate-100">#{row.rank}</td>
                    <th scope="row" className="px-3 py-2.5 text-left font-bold text-slate-900 dark:text-slate-100">{row.regionName}</th>
                    <td className="px-3 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">{formatAmountFull(row.target)}</td>
                    <td className="px-3 py-2.5 font-bold tabular-nums text-emerald-800 dark:text-emerald-300">{formatAmountFull(row.grossAmount)}</td>
                    <td className="px-3 py-2.5 font-extrabold tabular-nums text-slate-800 dark:text-slate-200">
                      {formatPercent(row.achievementPercentage)}
                      {row.achievementPercentage !== null && row.targetedGross !== row.grossAmount && (
                        <span className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">dari {formatAmountFull(row.targetedGross)} yang bertarget</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-semibold"><ChangeValue value={row.comparison} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelBody>
    </div>
  );
}
