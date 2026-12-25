import { COMPARISON_LABELS, COMPARISON_MODES, describeWindows } from "../../lib/comparison";
import { ChangeValue } from "../ui/ChangeValue";

import { AnalyticsSection } from "./AnalyticsSection";
import { formatAmount } from "./analytics-utils";

import type { AnalyticsComparison } from "../../types/analytics";
import type { ComparisonMode } from "../../types/comparison";

const LIST_LIMIT = 5;

interface PeriodComparisonProps {
  data: AnalyticsComparison;
  onModeChange: (mode: ComparisonMode) => void;
}

/** The chosen month against an earlier period: all together, and who changed most. */
export function PeriodComparison({ data, onModeChange }: PeriodComparisonProps) {
  const { total, regions, mode } = data;
  const compared = regions.flatMap((region) => (region.percentage === null ? [] : [{ ...region, percentage: region.percentage }]));
  const lists = [
    { title: "Kenaikan terbesar", rows: compared.filter((region) => region.percentage > 0).sort((a, b) => b.percentage - a.percentage) },
    { title: "Penurunan terbesar", rows: compared.filter((region) => region.percentage < 0).sort((a, b) => a.percentage - b.percentage) }
  ];
  const tiles = [
    { label: "Periode ini", value: formatAmount(total.current) },
    { label: "Periode pembanding", value: formatAmount(total.previous) },
    { label: "Perubahan", value: <ChangeValue value={total} explain className={total.percentage === null ? "text-sm font-semibold" : "text-xl"} /> }
  ];
  return (
    <AnalyticsSection
      title="Perbandingan periode" term="yoy"
      description={`${describeWindows(data)}. Persentase hanya dihitung bila wilayah yang melapor sama pada kedua periode.`}
      eyebrow="Historis"
      action={
        <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
          Bandingkan dengan
          <select
            value={mode}
            onChange={(event) => onModeChange(event.target.value as ComparisonMode)}
            className="mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900"
          >
            {COMPARISON_MODES.map((option) => <option key={option} value={option}>{COMPARISON_LABELS[option].long}</option>)}
          </select>
        </label>
      }
    >
      <dl className="grid gap-3 sm:grid-cols-3">
        {tiles.map(({ label, value }) => (
          <div key={label} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-800/60">
            <dt className="text-xs font-bold text-slate-700 dark:text-slate-300">{label}</dt>
            <dd className="mt-3 text-xl font-extrabold tabular-nums text-slate-900 dark:text-slate-100">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        {lists.map(({ title, rows }) => (
          <section key={title} aria-label={title}>
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-slate-100">{title}</h3>
            {rows.length === 0 ? (
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Tidak ada wilayah yang dapat dibandingkan.</p>
            ) : (
              <ol className="mt-2 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {rows.slice(0, LIST_LIMIT).map((region) => (
                  <li key={region.regionId} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block font-bold text-slate-900 dark:text-slate-100">{region.regionName}</span>
                      <span className="block text-slate-600 dark:text-slate-300">{formatAmount(region.previous)} menjadi {formatAmount(region.current)}</span>
                    </span>
                    <ChangeValue value={region} className="font-bold" />
                  </li>
                ))}
              </ol>
            )}
          </section>
        ))}
      </div>
    </AnalyticsSection>
  );
}
