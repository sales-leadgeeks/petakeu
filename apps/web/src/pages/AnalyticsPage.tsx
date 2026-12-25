import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCcw } from "lucide-react";

import { useAnalytics } from "../hooks/useAnalytics";
import { useRegions } from "../hooks/useRegions";
import { analyticsParamDefaults, mergeAnalyticsParams, parseAnalyticsParams, type AnalyticsParamValues } from "../lib/analytics-params";
import { AMOUNT_BASIS_LABELS, RANKING_CRITERION_LABELS } from "../lib/labels";
import { QueryState, queryStateProps } from "../components/ui/QueryState";
import { RevenueTypeSelect } from "../components/ui/RevenueTypeSelect";
import { Button } from "../components/ui/button";
import { KpiCards } from "../components/analytics/KpiCards";
import { MonthlyTrendChart } from "../components/analytics/MonthlyTrendChart";
import { ProvinceComparison } from "../components/analytics/ProvinceComparison";
import { RegionComparison } from "../components/analytics/RegionComparison";
import { ReportingDetailDrawer } from "../components/analytics/ReportingDetailDrawer";
import { ReportingMatrixTable, type SelectedReportingCell } from "../components/analytics/ReportingMatrixTable";
import { TargetVarianceChart } from "../components/analytics/TargetVarianceChart";
import { AnomalyList } from "../components/analytics/AnomalyList";
import { ForecastSection } from "../components/analytics/ForecastSection";
import { PeriodComparison } from "../components/analytics/PeriodComparison";
import { YtdTargetGauge } from "../components/analytics/YtdTargetGauge";
import { SavedViewsMenu } from "../components/dashboard/SavedViewsMenu";
import { hasAnalyticsData, formatPeriod, formatUpdatedAt, normalizeAnalyticsPeriod } from "../components/analytics/analytics-utils";
import { ScopeNotice } from "../components/ui/ScopeNotice";

import type { AnalyticsAmountBasis, AnalyticsRankingCriterion } from "../types/analytics";

interface AnalyticsPageProps {
  period?: string;
}

const FIELD_CLASS =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900";
const LABEL_CLASS = "text-xs font-bold text-slate-700 dark:text-slate-200";

function AnalyticsFilters({
  values,
  provinces,
  onChange
}: {
  values: AnalyticsParamValues;
  provinces: Array<{ id: string; name: string }>;
  onChange: (patch: Partial<AnalyticsParamValues>) => void;
}) {
  return (
    <section aria-labelledby="analytics-filter-heading" className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h2 id="analytics-filter-heading" className="text-sm font-extrabold text-slate-900 dark:text-slate-100">Filter analitik</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className={LABEL_CLASS}>
          Dari
          <input type="month" value={values.from} onChange={(event) => onChange({ from: event.target.value })} className={FIELD_CLASS} />
        </label>
        <label className={LABEL_CLASS}>
          Sampai
          <input type="month" value={values.to} onChange={(event) => onChange({ to: event.target.value })} className={FIELD_CLASS} />
        </label>
        <RevenueTypeSelect value={values.revenueTypes} onChange={(revenueTypes) => onChange({ revenueTypes })} />
        <label className={LABEL_CLASS}>
          Peringkat
          <select value={values.ranking} onChange={(event) => onChange({ ranking: event.target.value as AnalyticsRankingCriterion })} className={FIELD_CLASS}>
            {Object.entries(RANKING_CRITERION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className={LABEL_CLASS}>
          Basis nominal
          <select value={values.amountBasis} onChange={(event) => onChange({ amountBasis: event.target.value as AnalyticsAmountBasis })} className={FIELD_CLASS}>
            {Object.entries(AMOUNT_BASIS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className={LABEL_CLASS}>
          Provinsi
          <select
            multiple
            value={values.provinceIds}
            onChange={(event) => onChange({ provinceIds: [...event.target.selectedOptions].map((option) => option.value) })}
            className={`${FIELD_CLASS} h-10 py-1 text-xs`}
            aria-label="Pilih satu atau beberapa provinsi"
          >
            {provinces.map((province) => <option key={province.id} value={province.id}>{province.name}</option>)}
          </select>
        </label>
      </div>
    </section>
  );
}

export function AnalyticsPage({ period }: AnalyticsPageProps) {
  const analyticsPeriod = normalizeAnalyticsPeriod(period);
  // Filters live in the URL so reloads and shared links keep them.
  const [searchParams, setSearchParams] = useSearchParams();
  const values = useMemo(() => parseAnalyticsParams(searchParams, period), [searchParams, period]);
  // `searchParams` lags one render behind a navigation, so a second change made before
  // the re-render would build on stale params; chain on the not-yet-rendered value instead.
  const pendingParamsRef = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    pendingParamsRef.current = null;
  }, [searchParams]);
  const updateFilters = useCallback(
    (patch: Partial<AnalyticsParamValues>) => {
      const current = pendingParamsRef.current ?? searchParams;
      const next = mergeAnalyticsParams(
        current,
        { ...parseAnalyticsParams(current, period), ...patch },
        analyticsParamDefaults(period)
      );
      pendingParamsRef.current = next;
      setSearchParams(next, { replace: true });
    },
    [period, searchParams, setSearchParams]
  );
  const [selectedCell, setSelectedCell] = useState<SelectedReportingCell | null>(null);
  const provincesQuery = useRegions({ level: "province" });
  const query = useAnalytics({ ...values, period: analyticsPeriod, from: values.from || undefined, to: values.to || undefined });
  const filters = <AnalyticsFilters values={values} provinces={provincesQuery.data ?? []} onChange={updateFilters} />;

  const data = query.data;
  const isEmpty = !data || !hasAnalyticsData(data);
  const state = queryStateProps(query, isEmpty);
  const pageClass = "mx-auto max-w-[1500px] space-y-5 overflow-y-auto px-4 pb-10 pt-5 sm:px-6 lg:px-8";
  if (state.isLoading || state.isError || state.isEmpty || !data) {
    return (
      <div className={pageClass}>
        {filters}
        <QueryState
          {...state}
          loadingLabel="Memuat analitik…"
          errorTitle="Data analitik belum dapat dimuat"
          emptyTitle="Belum ada data analitik"
          emptyDescription="Belum ada laporan maupun target untuk filter yang dipilih. Ubah periode, provinsi, atau jenis penerimaan."
        >
          {null}
        </QueryState>
      </div>
    );
  }

  return (
    <div className={pageClass}>
      <header className="flex flex-col gap-4 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:flex-row sm:items-end sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400">Analitik eksekutif</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">Kinerja penerimaan daerah</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">Tren, target, perbandingan wilayah, dan kepatuhan pelaporan dalam satu tampilan.</p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>{formatPeriod(data.filters.period)}</span>
          <span aria-hidden="true">•</span>
          <span>{formatUpdatedAt(new Date(query.dataUpdatedAt).toISOString())}</span>
          <SavedViewsMenu page="analytics" isPublic={false} />
          <Button type="button" variant="outline" size="icon" aria-label="Muat ulang analitik" onClick={() => void query.refetch()}>
            <RefreshCcw className={query.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden="true" />
          </Button>
        </div>
      </header>
      <ScopeNotice />

      <KpiCards kpis={data.kpis} period={data.filters.period} amountBasis={data.filters.amountBasis} anomalies={data.anomalies.length} />

      {filters}

      {query.isError && <p className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="status">Data yang tampil adalah hasil terakhir; pembaruan terbaru gagal dimuat.</p>}

      <PeriodComparison data={data.comparison} onModeChange={(comparison) => updateFilters({ comparison })} />
      <AnomalyList data={data.anomalies} period={data.filters.period} />

      <YtdTargetGauge yearToDate={data.yearToDate} />
      <ForecastSection period={data.filters.period} provinceIds={values.provinceIds} revenueTypes={values.revenueTypes} />

      <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        <MonthlyTrendChart data={data.monthlyTrend} amountBasis={data.filters.amountBasis} />
        <TargetVarianceChart data={data.targetVsActual.regions} />
      </div>

      <RegionComparison topRegions={data.topRegions} bottomRegions={data.bottomRegions} criterion={data.filters.rankingCriterion} />
      <ProvinceComparison data={data.crossProvinceComparison} amountBasis={data.filters.amountBasis} comparison={data.comparison.mode} />
      <ReportingMatrixTable data={data.reportingMatrix} onSelect={setSelectedCell} />
      <ReportingDetailDrawer selection={selectedCell} revenueTypes={values.revenueTypes} onClose={() => setSelectedCell(null)} />
    </div>
  );
}
