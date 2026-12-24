import { formatNumber } from "../../lib/format";
import { formatAmount, formatPercent, portionOf } from "../analytics/analytics-utils";

import type { ReactNode } from "react";
import type { MapStatus } from "./region-stat";
import type { ChoroplethResponse } from "../../types/geo";

const CARD = "rounded-[24px] p-3 sm:p-5 flex flex-col justify-between space-y-3 sm:space-y-4";
const LIGHT_CARD = `${CARD} bg-white border border-slate-100 shadow-xs hover:shadow-md transition dark:border-slate-800 dark:bg-slate-900`;
const VALUE = "text-xl sm:text-3xl font-extrabold tracking-tight font-['Outfit'] tabular-nums";
const PILL = "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold";

interface KpiRowProps {
  status: MapStatus;
  isPublic: boolean;
  totals: ChoroplethResponse["metadata"]["totals"] | undefined;
  /** Change against the same month a year earlier; null when it cannot be computed. */
  yoyGrowth: number | null;
  provinceCount: string;
  periodLabel: string;
  /** Shown on hover while older figures stay visible after a failed refresh. */
  title?: string;
}

function LightCard({ label, value, testId, title, children }: { label: string; value: string; testId: string; title?: string; children: ReactNode }) {
  return (
    <div className={LIGHT_CARD} title={title}>
      <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">{label}</span>
      <span className={`${VALUE} text-slate-900 dark:text-slate-100`} data-testid={testId}>{value}</span>
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">{children}</div>
    </div>
  );
}

export function KpiRow({ status, isPublic, totals, yoyGrowth, provinceCount, periodLabel, title }: KpiRowProps) {
  const statusText =
    status === "loading" ? "—" : status === "error" ? "Gagal memuat" : status === "empty" || !totals ? "Belum ada data" : null;
  // The public role never sees rupiah, whatever is cached.
  const amount = (value: number | null | undefined) => (isPublic ? "Data terbatas" : statusText ?? formatAmount(value ?? null));
  const portion = (value: number | null | undefined) =>
    isPublic || statusText ? null : portionOf(value, totals?.gross);
  const netPortion = portion(totals?.net);
  const sharePortion = portion(totals?.share);

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5" data-testid="kpi-grid">
      <div className={`${CARD} relative overflow-hidden bg-brand-primary text-white shadow-md`} title={title}>
        <span className="text-xs sm:text-sm font-semibold text-emerald-100/90">Total Realisasi Bruto</span>
        <span className={VALUE} data-testid="kpi-gross">{amount(totals?.gross)}</span>
        <div className="flex flex-wrap items-center gap-2">
          {yoyGrowth !== null && (
            <span
              role="img"
              title="Tahun ke tahun"
              aria-label={`Pertumbuhan tahun ke tahun ${formatPercent(yoyGrowth, true)}`}
              className={`${PILL} gap-1 border-emerald-400/20 bg-brand-primary-hover text-emerald-200`}
              data-testid="kpi-yoy"
            >
              <span>{formatPercent(yoyGrowth, true)}</span>
              <span>YoY</span>
            </span>
          )}
          <span className="text-xs text-emerald-100/80 font-medium">Total periode {periodLabel}</span>
        </div>
      </div>

      <LightCard label="Setoran Bersih" value={amount(totals?.net)} testId="kpi-net" title={title}>
        {netPortion !== null && (
          <span className={`${PILL} border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300`}>
            {formatPercent(netPortion)}
          </span>
        )}
        <span>setelah bagian provinsi</span>
      </LightCard>

      <LightCard label="Bagian Provinsi" value={amount(totals?.share)} testId="kpi-cut" title={title}>
        {sharePortion !== null && (
          <span className={`${PILL} border-cyan-200 bg-cyan-50 text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300`}>
            {formatPercent(sharePortion)}
          </span>
        )}
        <span>dari total bruto</span>
      </LightCard>

      <LightCard
        label="Wilayah Melapor"
        value={statusText ?? `${formatNumber(totals!.reportedRegencies)}/${formatNumber(totals!.expectedRegencies)}`}
        testId="kpi-regions"
        title={title}
      >
        <span>kabupaten/kota di {provinceCount}</span>
      </LightCard>
    </div>
  );
}
