import { AnalyticsSection } from "./AnalyticsSection";
import { formatAmount, formatPercent, formatPeriod } from "./analytics-utils";

import type { AnalyticsYoyComparison } from "../../types/analytics";

export function YearOverYear({ data }: { data: AnalyticsYoyComparison }) {
  return (
    <AnalyticsSection
      title="Perbandingan historis YoY"
      description="Bulan terpilih dibandingkan dengan bulan yang sama pada tahun sebelumnya."
      eyebrow="Historis"
    >
      <dl className="grid gap-3 sm:grid-cols-3">
        {[
          { label: formatPeriod(data.period), value: formatAmount(data.currentTotal) },
          { label: formatPeriod(data.comparisonPeriod), value: formatAmount(data.previousTotal) },
          { label: "Pertumbuhan", value: formatPercent(data.growthPercentage, true) }
        ].map((item) => (
          <div key={item.label} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-800/60">
            <dt className="text-xs font-bold text-slate-700 dark:text-slate-300">{item.label}</dt>
            <dd className="mt-3 text-xl font-extrabold tabular-nums text-slate-900 dark:text-slate-100">{item.value}</dd>
          </div>
        ))}
      </dl>
      {data.growthPercentage === null && (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Pertumbuhan tidak dihitung karena salah satu bulan belum memiliki laporan atau nilainya nol.
        </p>
      )}
    </AnalyticsSection>
  );
}
