import { useState } from "react";
import { Building2, ChevronDown, ChevronUp } from "lucide-react";

import { formatCurrency } from "../../lib/format";
import { UNPUBLISHED_LABEL } from "../../lib/labels";
import { formatPercent, portionOf } from "../analytics/analytics-utils";
import { missingLabel, type RegionStat } from "../map/region-stat";

interface InfoCardProps {
  region: RegionStat | null;
  /** Public role: never show rupiah, even if an amount is passed. */
  restricted?: boolean;
}

export function InfoCard({ region, restricted = false }: InfoCardProps) {
  const [collapsed, setCollapsed] = useState(false);

  const amountText = (value: number | null): string => {
    if (!region) return "—";
    if (!region.reported) return missingLabel(restricted);
    if (restricted) return "Data terbatas";
    return value === null ? "—" : formatCurrency(value);
  };
  const portionText = (value: number | null): string => {
    const portion = region && !restricted ? portionOf(value, region.value) : null;
    return portion === null ? "" : ` ${formatPercent(portion)}`;
  };

  return (
    <div className="bg-white border border-slate-200/80 w-full max-w-sm rounded-3xl p-5 shadow-lg transition-all duration-300 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200/60 shadow-xs sm:flex dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
            <Building2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 font-['Outfit'] dark:text-emerald-400">Wilayah Dipilih</p>
            <h2 className="text-base font-black tracking-tight text-slate-900 font-['Outfit'] truncate dark:text-slate-100" title={region?.name}>{region?.name ?? "—"}</h2>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-900 transition dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white"
          aria-label={collapsed ? "Buka rincian" : "Tutup rincian"}
        >
          {collapsed ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronUp className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>

      {!collapsed && (
        <>
          <dl className="mt-4 space-y-2.5" data-testid="region-info">
            <div className="rounded-2xl border border-slate-100 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/60">
              <dt className="text-[10px] font-bold text-slate-500 uppercase tracking-wider dark:text-slate-400">Realisasi bruto</dt>
              <dd className="mt-1 text-lg font-black text-slate-900 tracking-tight font-['JetBrains_Mono'] tabular-nums dark:text-slate-100">{amountText(region?.value ?? null)}</dd>
            </div>
            {region?.reported && !restricted && (
              <>
                <div className="rounded-2xl border border-amber-200/80 bg-amber-50/60 px-3 py-2 dark:border-amber-800 dark:bg-amber-950/30">
                  <dt className="text-[10px] font-bold text-amber-800 dark:text-amber-300">Bagian provinsi{portionText(region.shareAmount)}</dt>
                  <dd className="text-xs font-bold text-amber-900 font-['JetBrains_Mono'] dark:text-amber-200">{amountText(region.shareAmount)}</dd>
                </div>
                <div className="rounded-2xl border border-cyan-200/80 bg-cyan-50/60 px-3 py-2 dark:border-cyan-800 dark:bg-cyan-950/30">
                  <dt className="text-[10px] font-bold text-cyan-800 dark:text-cyan-300">Setoran bersih{portionText(region.netAmount)}</dt>
                  <dd className="text-xs font-bold text-cyan-900 font-['JetBrains_Mono'] dark:text-cyan-200">{amountText(region.netAmount)}</dd>
                </div>
              </>
            )}
          </dl>
          {region?.reported && <p className="mt-3 text-xs font-bold text-slate-600 dark:text-slate-300">{region.classLabel}</p>}
          {region?.unpublished && (
            <p className="mt-2 inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              {UNPUBLISHED_LABEL}
            </p>
          )}
        </>
      )}
    </div>
  );
}
