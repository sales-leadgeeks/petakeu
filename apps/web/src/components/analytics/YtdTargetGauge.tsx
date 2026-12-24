import { Rupiah } from "../ui/Rupiah";

import { formatPercent, formatPeriod, gaugeArcPath } from "./analytics-utils";

import type { AnalyticsYearToDate } from "../../types/analytics";

/** Year-to-date realization against target, for the regions that have a target. */
export function YtdTargetGauge({ yearToDate }: { yearToDate: AnalyticsYearToDate }) {
  const { from, to, totalActual, totalTarget, achievementPercentage } = yearToDate;
  return (
    <section
      aria-labelledby="ytd-gauge-heading"
      className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
    >
      <h2 id="ytd-gauge-heading" className="text-sm font-extrabold text-slate-900 dark:text-slate-100">Capaian target tahun berjalan</h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Realisasi dibanding target, {formatPeriod(from)}–{formatPeriod(to)}. Hanya wilayah yang memiliki target.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-6">
        <div className="relative flex flex-col items-center">
          <svg className="h-24 w-44" viewBox="0 0 100 50" aria-hidden="true">
            <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="var(--color-chart-grid)" strokeWidth="12" strokeLinecap="round" />
            {achievementPercentage !== null && achievementPercentage > 0 && (
              <path d={gaugeArcPath(achievementPercentage)} fill="none" stroke="var(--color-brand-primary)" strokeWidth="12" strokeLinecap="round" />
            )}
          </svg>
          <span className="-mt-7 text-2xl font-extrabold tabular-nums text-slate-900 dark:text-slate-100" data-testid="ytd-gauge-value">
            {formatPercent(achievementPercentage)}
          </span>
        </div>
        <dl className="space-y-2 text-xs">
          <div>
            <dt className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Realisasi tahun berjalan</dt>
            <dd className="text-sm font-extrabold text-slate-900 dark:text-slate-100"><Rupiah value={totalActual} compact={false} /></dd>
          </div>
          <div>
            <dt className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Target tahun berjalan</dt>
            <dd className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
              {totalTarget === null ? "Target belum ditetapkan" : <Rupiah value={totalTarget} compact={false} />}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
