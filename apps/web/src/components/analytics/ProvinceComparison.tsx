import { useMemo } from "react";

import { COMPARISON_LABELS } from "../../lib/comparison";
import { sortRows, useSortState } from "../../lib/table";
import { AMOUNT_BASIS_LABELS } from "../../lib/labels";
import { QueryState } from "../ui/QueryState";
import { Rupiah } from "../ui/Rupiah";
import { SortableHeader } from "../ui/SortableHeader";

import { AnalyticsSection } from "./AnalyticsSection";
import { formatPercent } from "./analytics-utils";

import type { AnalyticsAmountBasis, AnalyticsProvinceMetric } from "../../types/analytics";
import type { ComparisonMode } from "../../types/comparison";

type SortKey = "name" | "actual" | "target" | "achievement" | "growth" | "coverage";

const SORT_VALUES: Record<SortKey, (province: AnalyticsProvinceMetric) => string | number | null> = {
  name: (province) => province.provinceName,
  actual: (province) => province.actual,
  target: (province) => province.target,
  achievement: (province) => province.achievementPercentage,
  growth: (province) => province.growthPercentage,
  coverage: (province) => province.coveragePercentage
};

export function ProvinceComparison({ data, amountBasis, comparison }: { data: AnalyticsProvinceMetric[]; amountBasis: AnalyticsAmountBasis; comparison: ComparisonMode }) {
  const { sort, toggleSort } = useSortState<SortKey>();
  const rows = useMemo(
    () => sortRows(data, sort.key, sort.dir, (province, key) => SORT_VALUES[key](province)),
    [data, sort.key, sort.dir]
  );
  const headerClass = "px-4 py-3 font-extrabold";
  const cellClass = "px-4 py-3 text-right font-semibold tabular-nums";
  return (
    <AnalyticsSection
      title="Perbandingan antarprovinsi"
      description="Jumlah kabupaten/kota yang sudah melapor. Capaian hanya menghitung wilayah yang memiliki target."
      eyebrow="Lintas provinsi"
    >
      <QueryState isLoading={false} isError={false} isEmpty={data.length === 0} emptyTitle="Data provinsi belum tersedia.">
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel perbandingan analitik">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
              <tr>
                <SortableHeader label="Provinsi" sortKey="name" sort={sort} onSort={toggleSort} className={headerClass} />
                <SortableHeader label={`Realisasi (${AMOUNT_BASIS_LABELS[amountBasis].toLowerCase()})`} sortKey="actual" sort={sort} onSort={toggleSort} firstDir="desc" align="right" className={headerClass} />
                <SortableHeader label="Target" sortKey="target" sort={sort} onSort={toggleSort} firstDir="desc" align="right" className={headerClass} />
                <SortableHeader label="Pencapaian" sortKey="achievement" sort={sort} onSort={toggleSort} firstDir="desc" align="right" className={headerClass} />
                <SortableHeader label={COMPARISON_LABELS[comparison].short} sortKey="growth" sort={sort} onSort={toggleSort} firstDir="desc" align="right" className={headerClass} />
                <SortableHeader label="Pelaporan" sortKey="coverage" sort={sort} onSort={toggleSort} firstDir="desc" align="right" className={headerClass} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((province) => (
                <tr key={province.provinceId ?? province.provinceName} className="text-slate-700 dark:text-slate-300">
                  <th scope="row" className="px-4 py-3 text-left font-bold text-slate-900 dark:text-slate-100">{province.provinceName}</th>
                  <td className={cellClass}><Rupiah value={province.actual} compact={false} /></td>
                  <td className={cellClass}><Rupiah value={province.target} compact={false} /></td>
                  <td className={cellClass}>{formatPercent(province.achievementPercentage)}</td>
                  <td className={cellClass}>{formatPercent(province.growthPercentage, true)}</td>
                  <td className={cellClass}>
                    {province.reportedRegencies}/{province.expectedRegencies} ({formatPercent(province.coveragePercentage)})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </QueryState>
    </AnalyticsSection>
  );
}
