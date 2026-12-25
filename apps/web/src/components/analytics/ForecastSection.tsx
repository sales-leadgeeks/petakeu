import { useState } from "react";

import { useForecast } from "../../hooks/useAnalytics";
import { formatNumber } from "../../lib/format";
import { Button } from "../ui/button";
import { QueryState, queryStateProps } from "../ui/QueryState";

import { AnalyticsSection } from "./AnalyticsSection";
import { formatAmount, formatPercent, formatPeriod } from "./analytics-utils";

import type { ForecastReason, RegionForecast } from "../../types/forecast";

const FIRST = 10;

const REASONS: Record<ForecastReason, string> = {
  incomplete_target: "target belum diisi untuk 12 bulan",
  missing_months: "ada bulan tahun ini yang belum dilaporkan",
  short_history: "belum ada dua tahun lengkap sebelumnya",
  no_pattern: "pola tahun sebelumnya tidak dapat dipakai"
};

type Projected = RegionForecast & { achievement: NonNullable<RegionForecast["achievement"]> };

/** Low to high as a band, the projection as a mark, the target as a line. */
function RangeBar({ achievement: { low, projected, high }, scale }: { achievement: Projected["achievement"]; scale: number }) {
  const at = (percentage: number) => `${Math.min(100, (percentage / scale) * 100)}%`;
  return (
    <div className="relative h-4 min-w-40" aria-hidden="true">
      <div className="absolute inset-x-0 top-1/2 h-px bg-slate-200 dark:bg-slate-700" />
      <div className="absolute top-1 h-2 min-w-0.5 rounded bg-emerald-200 dark:bg-emerald-800" style={{ left: at(low), width: `calc(${at(high)} - ${at(low)})` }} />
      <div className="absolute top-0 h-4 w-px bg-slate-500 dark:bg-slate-300" style={{ left: at(100) }} />
      <div className="absolute top-0.5 h-3 w-3 -translate-x-1/2 rounded-full border-2 border-white bg-emerald-700 dark:border-slate-900 dark:bg-emerald-400" style={{ left: at(projected) }} />
    </div>
  );
}

interface ForecastSectionProps {
  period: string | undefined;
  provinceIds: string[];
  revenueTypes: string[];
}

/** Where each region will stand at the end of the year, how sure that is, and why some have no projection. */
export function ForecastSection({ period, provinceIds, revenueTypes }: ForecastSectionProps) {
  const query = useForecast(period, { provinceIds, revenueTypes });
  const [showAll, setShowAll] = useState(false);
  const data = query.data;
  const projected = (data?.regions ?? []).filter((region): region is Projected => region.achievement !== null).sort((a, b) => a.achievement.projected - b.achievement.projected);
  const without = new Map<ForecastReason, number>();
  for (const { reason } of data?.regions ?? []) if (reason) without.set(reason, (without.get(reason) ?? 0) + 1);
  const scale = Math.max(120, ...projected.map((region) => Math.min(200, region.achievement.high)));

  return (
    <AnalyticsSection
      title={`Proyeksi akhir tahun${period ? ` ${period.slice(0, 4)}` : ""}`}
      term="proyeksi"
      description={`Setoran sampai ${formatPeriod(period)} dibagi dengan bagian setahun yang biasanya sudah masuk pada bulan ini di wilayah tersebut. Ini perkiraan, bukan realisasi.`}
      eyebrow="Proyeksi"
    >
      <QueryState {...queryStateProps(query, !data?.regions.length)} loadingLabel="Menghitung proyeksi…" errorTitle="Proyeksi belum dapat dimuat" emptyTitle="Belum ada target tahun ini" emptyDescription="Proyeksi membandingkan perkiraan setoran setahun dengan target setahun. Isi target untuk 12 bulan di halaman Target Pendapatan.">
        {data?.total && (
          <p className="mb-4 text-sm text-slate-700 dark:text-slate-200">
            {formatNumber(data.total.regions)} wilayah diperkirakan mencapai <strong className="tabular-nums">{formatAmount(data.total.projected)}</strong>, atau{" "}
            <strong className="tabular-nums">{formatPercent(data.total.achievementPercentage)}</strong> dari targetnya ({formatAmount(data.total.target)}).
          </p>
        )}
        {projected.length > 0 && (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} role="region" aria-label="Proyeksi per wilayah">
            <table className="w-full min-w-[820px] text-left text-xs">
              <caption className="sr-only">Proyeksi capaian target akhir tahun per wilayah, yang terendah lebih dulu</caption>
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <tr>
                  <th scope="col" className="px-4 py-3">Wilayah</th>
                  <th scope="col" className="px-4 py-3 text-right">Sampai kini</th>
                  <th scope="col" className="px-4 py-3 text-right">Target setahun</th>
                  <th scope="col" className="px-4 py-3">Proyeksi capaian (garis: 100% target)</th>
                  <th scope="col" className="px-4 py-3 text-right">Kisaran</th>
                  <th scope="col" className="px-4 py-3 text-right">Rata-rata meleset</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(showAll ? projected : projected.slice(0, FIRST)).map((region) => (
                  <tr key={region.regionId} className="text-slate-700 dark:text-slate-300">
                    <th scope="row" className="px-4 py-3 text-left font-bold text-slate-900 dark:text-slate-100">{region.regionName}</th>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatAmount(region.toDate)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatAmount(region.target)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">{formatPercent(region.achievement.projected)}</span>
                        <div className="grow"><RangeBar achievement={region.achievement} scale={scale} /></div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatPercent(region.achievement.low)} – {formatPercent(region.achievement.high)}</td>
                    <td className="px-4 py-3 text-right tabular-nums" title={`Diuji pada ${region.years.slice(1).join(", ")} dengan data tahun sebelumnya`}>{formatPercent(region.error)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {projected.length > FIRST && (
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Tampilkan lebih sedikit" : `Tampilkan semua (${projected.length})`}
          </Button>
        )}
        {without.size > 0 && (
          <div className="mt-4 text-xs leading-5 text-slate-600 dark:text-slate-300">
            <p className="font-bold">Tanpa proyeksi:</p>
            <ul className="list-disc pl-5">
              {[...without].map(([reason, count]) => <li key={reason}>{formatNumber(count)} wilayah: {REASONS[reason]}</li>)}
            </ul>
          </div>
        )}
      </QueryState>
    </AnalyticsSection>
  );
}
