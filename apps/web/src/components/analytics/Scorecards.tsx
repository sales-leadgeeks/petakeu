import { formatNumber } from "../../lib/format";
import { AMOUNT_BASIS_LABELS } from "../../lib/labels";
import { Rupiah } from "../ui/Rupiah";
import { Term } from "../ui/Term";

import { formatAmount, formatPercent } from "./analytics-utils";

import type { ReactNode } from "react";
import type { GlossaryId } from "../../lib/glossary";
import type { AnalyticsOverview } from "../../types/analytics";

/** The chosen months at a glance: received, target, achievement, reports that are missing, provinces that report. */
export function Scorecards({ data }: { data: AnalyticsOverview }) {
  const { kpis, targetVsActual: targets, crossProvinceComparison: provinces, filters, reportingMatrix } = data;
  const { missing, delayed, pending } = reportingMatrix.summary;
  const reporting = provinces.filter((province) => province.submittedReports > 0).length;
  const complete = provinces.filter((province) => province.submittedReports === province.expectedReports).length;
  const gap = targets.variance;
  const cards: Array<{ label: string; term: GlossaryId; value: ReactNode; helper: string }> = [
    {
      label: `Setoran diterima (${AMOUNT_BASIS_LABELS[filters.amountBasis].toLowerCase()})`,
      term: filters.amountBasis === "gross" ? "bruto" : filters.amountBasis === "share" ? "bagi-hasil" : "netto",
      value: kpis.nationalTotal === null ? "Belum lapor" : <Rupiah value={kpis.nationalTotal} />,
      helper: kpis.unpublishedRegencies > 0 ? `${formatNumber(kpis.unpublishedRegencies)} wilayah memuat data yang belum dipublikasikan` : "semua data sudah dipublikasikan"
    },
    {
      label: "Target",
      term: "target",
      value: targets.totalTarget === null ? "Belum ditetapkan" : <Rupiah value={targets.totalTarget} />,
      helper: targets.totalTarget === null ? "isi target di halaman Target Pendapatan" : `setoran bertarget ${formatAmount(targets.totalActual)}`
    },
    {
      label: "Capaian target",
      term: "capaian",
      value: formatPercent(targets.achievementPercentage),
      helper: gap === null ? "belum dapat dihitung" : gap < 0 ? `kurang ${formatAmount(-gap)} dari target` : gap > 0 ? `lebih ${formatAmount(gap)} dari target` : "tepat sesuai target"
    },
    {
      label: "Laporan belum masuk",
      term: "belum-lapor",
      value: formatNumber(missing + delayed),
      helper: `${formatNumber(kpis.reportingSubmitted)} dari ${formatNumber(kpis.reportingExpected)} sudah masuk (${formatPercent(kpis.reportingCoverage)})${pending > 0 ? `, ${formatNumber(pending)} belum jatuh tempo` : ""}`
    },
    {
      label: "Provinsi melapor",
      term: "kelengkapan",
      value: `${formatNumber(reporting)}/${formatNumber(provinces.length)}`,
      helper: `${formatNumber(complete)} provinsi lengkap`
    }
  ];
  return (
    <section aria-labelledby="scorecards-heading">
      <h2 id="scorecards-heading" className="sr-only">Angka utama</h2>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {cards.map(({ label, term, value, helper }) => (
          <div key={label} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <dt className="text-xs font-semibold text-slate-600 dark:text-slate-300">{label} <Term id={term} /></dt>
            <dd className="mt-2 text-2xl font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-slate-100">{value}</dd>
            <dd className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{helper}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
