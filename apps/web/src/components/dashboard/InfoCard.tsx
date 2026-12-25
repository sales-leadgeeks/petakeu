import { COMPARISON_LABELS, describeAnomaly } from "../../lib/comparison";
import { formatCurrency, formatNumber } from "../../lib/format";
import { UNPUBLISHED_LABEL } from "../../lib/labels";
import { formatPercent, portionOf } from "../analytics/analytics-utils";
import { missingLabel, type RegionStat } from "../map/region-stat";
import { ChangeValue } from "../ui/ChangeValue";

import type { ComparisonMode } from "../../types/comparison";

interface InfoCardProps {
  region: RegionStat | null;
  /** Public role: never show rupiah, even if an amount is passed. */
  restricted?: boolean;
  /** What the change is measured against. */
  comparison?: ComparisonMode;
}

/** The chosen region, or the one pointed at. */
export function InfoCard({ region, restricted = false, comparison }: InfoCardProps) {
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
  const parts = region?.reported && !restricted ? [["Bagian provinsi", region.shareAmount], ["Setoran bersih", region.netAmount]] as const : [];

  return (
    <section aria-labelledby="map-region-heading" className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Wilayah dipilih</p>
      <h3 id="map-region-heading" className="text-base font-bold text-slate-900 dark:text-slate-100">{region?.name ?? "—"}</h3>
      <dl className="mt-3 space-y-2" data-testid="region-info">
        <div>
          <dt className="text-xs text-slate-600 dark:text-slate-300">Realisasi bruto</dt>
          <dd className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">{amountText(region?.value ?? null)}</dd>
          {region?.reported && region.comparison && comparison && (
            <dd className="text-xs text-slate-700 dark:text-slate-200">
              {COMPARISON_LABELS[comparison].short}: <ChangeValue value={region.comparison} explain />
            </dd>
          )}
          {region?.coverage && region.reported && (
            <dd className="text-xs text-slate-700 dark:text-slate-200">
              {formatNumber(region.coverage.reported)} dari {formatNumber(region.coverage.expected)} kabupaten/kota melapor
            </dd>
          )}
        </div>
        {parts.map(([label, amount]) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-slate-100 pt-2 text-xs dark:border-slate-800">
            <dt className="text-slate-600 dark:text-slate-300">{label}{portionText(amount)}</dt>
            <dd className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{amountText(amount)}</dd>
          </div>
        ))}
      </dl>
      {region?.reported && <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{region.classLabel}</p>}
      {region?.anomaly && !restricted && (
        <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
          <span className="block font-bold">Nilai tidak biasa</span>
          {describeAnomaly(region.anomaly)}
        </p>
      )}
      {region?.unpublished && (
        <p className="mt-3 inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">{UNPUBLISHED_LABEL}</p>
      )}
    </section>
  );
}
