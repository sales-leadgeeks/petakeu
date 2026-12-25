import { Rupiah } from "../ui/Rupiah";

import { formatPercent, formatPeriod, percentWidth } from "./analytics-utils";

import type { AnalyticsYearToDate } from "../../types/analytics";

/** Year-to-date realization against target, for the regions that have a target. */
export function YtdTargetGauge({ yearToDate }: { yearToDate: AnalyticsYearToDate }) {
  const { from, to, totalActual, totalTarget, achievementPercentage } = yearToDate;
  return (
    <section aria-labelledby="ytd-gauge-heading">
      <h2 id="ytd-gauge-heading" className="font-heading text-xl font-bold tracking-tight">Capaian target tahun berjalan</h2>
      <p className="mt-0.5 text-sm text-(--ink)/80">
        Realisasi dibanding target, {formatPeriod(from)}–{formatPeriod(to)}. Hanya wilayah yang memiliki target.
      </p>
      <p className="mt-4 font-heading text-5xl font-extrabold tracking-tight tabular-nums" data-testid="ytd-gauge-value">{formatPercent(achievementPercentage)}</p>
      {achievementPercentage !== null && (
        <div className="ls-tube mt-3" aria-hidden="true">
          <i style={{ width: percentWidth(achievementPercentage) }} />
        </div>
      )}
      <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2">
        <div>
          <dt className="text-xs text-(--ink)/80">Realisasi tahun berjalan</dt>
          <dd className="text-sm font-bold"><Rupiah value={totalActual} compact={false} /></dd>
        </div>
        <div>
          <dt className="text-xs text-(--ink)/80">Target tahun berjalan</dt>
          <dd className="text-sm font-bold">{totalTarget === null ? "Target belum ditetapkan" : <Rupiah value={totalTarget} compact={false} />}</dd>
        </div>
      </dl>
    </section>
  );
}
