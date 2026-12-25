import { useMemo } from "react";

import { formatNumber } from "../../lib/format";
import { sortRows, useSortState } from "../../lib/table";
import { SortableHeader } from "../ui/SortableHeader";

import { AnalyticsSection } from "./AnalyticsSection";
import { formatPercent } from "./analytics-utils";

import type { AnalyticsProvinceMetric } from "../../types/analytics";

type SortKey = "name" | "expected" | "submitted" | "missing" | "coverage";

const SORT_VALUES: Record<SortKey, (province: AnalyticsProvinceMetric) => string | number> = {
  name: (province) => province.provinceName,
  expected: (province) => province.expectedReports,
  submitted: (province) => province.submittedReports,
  missing: (province) => province.expectedReports - province.submittedReports,
  coverage: (province) => province.coveragePercentage
};

/** How many of the reports of each province arrived, one per kabupaten/kota and month. */
export function ProvinceCoverage({ data }: { data: AnalyticsProvinceMetric[] }) {
  const { sort, toggleSort } = useSortState<SortKey>("coverage");
  const rows = useMemo(() => sortRows(data, sort.key, sort.dir, (province, key) => SORT_VALUES[key](province)), [data, sort.key, sort.dir]);
  const numbers = [["Diharapkan", "expected"], ["Masuk", "submitted"], ["Belum", "missing"]] as const;
  return (
    <AnalyticsSection title="Kelengkapan laporan per provinsi" term="kelengkapan" description="Satu laporan untuk setiap kabupaten/kota dan bulan pada rentang terpilih. Laporan Rp 0 dihitung sebagai laporan." eyebrow="Kepatuhan">
      <div className="max-h-96 overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} role="region" aria-label="Tabel kelengkapan laporan">
        <table className="w-full min-w-[520px] text-left text-xs">
          <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <tr>
              <SortableHeader label="Provinsi" sortKey="name" sort={sort} onSort={toggleSort} className="px-4 py-3" />
              {numbers.map(([label, key]) => <SortableHeader key={key} label={label} sortKey={key} sort={sort} onSort={toggleSort} firstDir="desc" align="right" className="px-4 py-3 text-right" />)}
              <SortableHeader label="Cakupan" sortKey="coverage" sort={sort} onSort={toggleSort} className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((province) => (
              <tr key={province.provinceId ?? province.provinceName} className="text-slate-700 dark:text-slate-300">
                <th scope="row" className="px-4 py-2.5 text-left font-bold text-slate-900 dark:text-slate-100">{province.provinceName}</th>
                {numbers.map(([, key]) => <td key={key} className="px-4 py-2.5 text-right tabular-nums">{formatNumber(Number(SORT_VALUES[key](province)))}</td>)}
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <div className="h-2 min-w-20 grow overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true">
                      <div className="h-full bg-emerald-700 dark:bg-emerald-400" style={{ width: `${province.coveragePercentage}%` }} />
                    </div>
                    <span className="w-14 shrink-0 text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatPercent(province.coveragePercentage)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AnalyticsSection>
  );
}
