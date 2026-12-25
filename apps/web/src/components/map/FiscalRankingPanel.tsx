import { useMemo } from "react";

import { COMPARISON_LABELS } from "../../lib/comparison";
import { sortRows, useSortState } from "../../lib/table";
import { cn } from "../../lib/utils";
import { ChangeValue } from "../ui/ChangeValue";
import { SortableHeader } from "../ui/SortableHeader";
import { formatAmountFull, formatPercent } from "../analytics/analytics-utils";

import { CHIP, PANEL_CARD, PanelBody, PanelMessage } from "./MapPanel";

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
    <div className={cn(PANEL_CARD, "space-y-5 [--r:32px]")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-2xl font-bold leading-tight tracking-tight">Peringkat Realisasi Penerimaan (FiscalView)</h2>
          <p className="mt-0.5 text-sm text-(--ink)/75">Realisasi bruto dan target per kabupaten/kota, {periodLabel}.</p>
        </div>
        <span className={CHIP}>
          {ROW_LIMIT} Daerah Teratas
        </span>
      </div>

      <PanelBody status={status} onRetry={onRetry} query={analytics}>
        {rows.length === 0 ? (
          <PanelMessage>Belum ada wilayah yang melapor.</PanelMessage>
        ) : (
          <div className="ls-well overflow-x-auto px-2 py-1 sm:px-3" tabIndex={0} aria-label="Tabel peringkat realisasi terhadap target">
            <table className="w-full text-left text-sm font-medium text-(--ink)/85">
              <thead className="text-xs font-semibold text-(--ink)/80">
                <tr>
                  <SortableHeader label="Peringkat" sortKey="rank" sort={sort} onSort={toggleSort} className="px-3 py-3" buttonClassName="normal-case" />
                  <SortableHeader label="Daerah" sortKey="name" sort={sort} onSort={toggleSort} className="px-3 py-3" buttonClassName="normal-case" />
                  <SortableHeader label="Target (Rp)" sortKey="target" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-3" buttonClassName="normal-case" />
                  <SortableHeader label="Realisasi (Rp)" sortKey="actual" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-3" buttonClassName="normal-case" />
                  <SortableHeader label="% Capai" sortKey="achievement" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-3" buttonClassName="normal-case" />
                  <SortableHeader label={COMPARISON_LABELS[analytics.data?.comparison.mode ?? "yoy"].short} sortKey="change" sort={sort} onSort={toggleSort} firstDir="desc" className="px-3 py-3" buttonClassName="normal-case" />
                </tr>
              </thead>
              <tbody className="divide-y divide-(--ink)/10 border-t border-(--ink)/10">
                {sorted.map((row) => (
                  <tr key={row.regionId} className="hover:bg-(--c2)/12">
                    <td className="px-3 py-3 font-bold tabular-nums text-(--ink)">#{row.rank}</td>
                    <th scope="row" className="px-3 py-3 text-left font-bold text-(--ink)">{row.regionName}</th>
                    <td className="px-3 py-3 tabular-nums">{formatAmountFull(row.target)}</td>
                    <td className="px-3 py-3 font-bold tabular-nums text-emerald-800 dark:text-emerald-300">{formatAmountFull(row.grossAmount)}</td>
                    <td className="px-3 py-3 font-bold tabular-nums text-(--ink)">
                      {formatPercent(row.achievementPercentage)}
                      {row.achievementPercentage !== null && row.targetedGross !== row.grossAmount && (
                        <span className="block text-xs font-medium text-(--ink)/80">dari {formatAmountFull(row.targetedGross)} yang bertarget</span>
                      )}
                    </td>
                    <td className="px-3 py-3 font-semibold"><ChangeValue value={row.comparison} /></td>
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
