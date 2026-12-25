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
    <section aria-labelledby="map-region-heading" className="night-line lg:border-t lg:pt-5">
      <p className="text-xs font-medium text-(--ink)/80">Wilayah dipilih</p>
      <h3 id="map-region-heading" className="font-heading text-2xl font-bold leading-tight tracking-tight">{region?.name ?? "—"}</h3>
      <dl className="mt-3 space-y-2" data-testid="region-info">
        <div>
          <dt className="text-xs text-(--ink)/80">Realisasi bruto</dt>
          <dd className="font-heading text-xl font-bold tabular-nums">{amountText(region?.value ?? null)}</dd>
          {region?.reported && region.comparison && comparison && (
            <dd className="text-xs text-(--ink)/85">
              {COMPARISON_LABELS[comparison].short}: <ChangeValue value={region.comparison} explain />
            </dd>
          )}
          {region?.coverage && region.reported && (
            <dd className="text-xs text-(--ink)/85">
              {formatNumber(region.coverage.reported)} dari {formatNumber(region.coverage.expected)} kabupaten/kota melapor
            </dd>
          )}
        </div>
        {parts.map(([label, amount]) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 night-line border-t pt-2 text-xs">
            <dt className="text-(--ink)/80">{label}{portionText(amount)}</dt>
            <dd className="font-semibold tabular-nums">{amountText(amount)}</dd>
          </div>
        ))}
      </dl>
      {region?.reported && <p className="mt-2 text-xs text-(--ink)/80">{region.classLabel}</p>}
      {region?.anomaly && !restricted && (
        <p className="ls-well mt-3 px-3.5 py-2.5 text-xs leading-5 text-amber-100">
          <span className="block font-bold">Nilai tidak biasa</span>
          {describeAnomaly(region.anomaly)}
        </p>
      )}
      {region?.unpublished && (
        <p className="ls-well ls-pill mt-3 inline-flex px-3 py-1 text-xs font-semibold text-amber-200">{UNPUBLISHED_LABEL}</p>
      )}
    </section>
  );
}
