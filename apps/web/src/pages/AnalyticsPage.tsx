import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCcw } from "lucide-react";

import { useAnalytics } from "../hooks/useAnalytics";
import { useRegions } from "../hooks/useRegions";
import { analyticsParamDefaults, mergeAnalyticsParams, parseAnalyticsParams, type AnalyticsParamValues } from "../lib/analytics-params";
import { AMOUNT_BASIS_LABELS, RANKING_CRITERION_LABELS } from "../lib/labels";
import { refreshRevenueQueries } from "../lib/revenue-queries";
import { QueryState, queryStateProps } from "../components/ui/QueryState";
import { ProvinceFilter } from "../components/reports/ProvinceFilter";
import { RevenueTypeSelect } from "../components/ui/RevenueTypeSelect";
import { Button } from "../components/ui/button";
import { ProvinceCoverage } from "../components/analytics/ProvinceCoverage";
import { Scorecards } from "../components/analytics/Scorecards";
import { MonthlyTrendChart } from "../components/analytics/MonthlyTrendChart";
import { ProvinceComparison } from "../components/analytics/ProvinceComparison";
import { RegionComparison } from "../components/analytics/RegionComparison";
import { ReportingDetailDrawer } from "../components/analytics/ReportingDetailDrawer";
import { ReportingMatrixSection, type SelectedReportingCell } from "../components/analytics/ReportingMatrixTable";
import { TargetVarianceChart } from "../components/analytics/TargetVarianceChart";
import { AnomalyList } from "../components/analytics/AnomalyList";
import { ForecastSection } from "../components/analytics/ForecastSection";
import { PeriodComparison } from "../components/analytics/PeriodComparison";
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
  provincesStatus,
  onChange
}: {
  values: AnalyticsParamValues;
  provinces: Array<{ id: string; name: string }>;
  provincesStatus: "pending" | "error" | "success";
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
        <div className={LABEL_CLASS}>
          <span aria-hidden="true">Provinsi</span>
          <ProvinceFilter options={provinces} value={values.provinceIds} onChange={(provinceIds) => onChange({ provinceIds })} status={provincesStatus} className={FIELD_CLASS} />
        </div>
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
  // Comparisons and unusual amounts are about the last month of the range.
  const chosen = { ...values, period: values.to || analyticsPeriod, from: values.from || undefined, to: values.to || undefined };
  const queryClient = useQueryClient();
  const query = useAnalytics(chosen);

  const data = query.data;
  const state = queryStateProps(query, !data || !hasAnalyticsData(data));
  const ready = data && !state.isLoading && !state.isError && !state.isEmpty;
  const { from, to } = data?.filters ?? { from: chosen.from, to: chosen.to };
  // Title and filters are there in every state. If they came and went, whoever has just chosen something would lose their place.
  return (
    <div className="mx-auto max-w-[1500px] space-y-5 pb-10">
      <header className="flex flex-col gap-4 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400">Analitik eksekutif</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">Kinerja penerimaan daerah</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">Tren, target, perbandingan wilayah, dan kepatuhan pelaporan dalam satu tampilan.</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {to && <span className="font-bold text-slate-900 dark:text-slate-100">{!from || from === to ? formatPeriod(to) : `${formatPeriod(from)} – ${formatPeriod(to)}`}</span>}
            {data && <span className="ml-2">Dimuat {formatUpdatedAt(new Date(query.dataUpdatedAt).toISOString())}</span>}
          </p>
          <div className="flex items-center gap-2">
            <SavedViewsMenu page="analytics" isPublic={false} />
            <Button type="button" variant="outline" size="icon" aria-label="Muat ulang analitik" className="shrink-0" onClick={() => void refreshRevenueQueries(queryClient)}>
              <RefreshCcw className={query.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </header>
      <ScopeNotice />

      <AnalyticsFilters values={values} provinces={provincesQuery.data ?? []} provincesStatus={provincesQuery.status} onChange={updateFilters} />

      {!ready ? (
        <QueryState
          {...state}
          loadingLabel="Memuat analitik…"
          errorTitle="Data analitik belum dapat dimuat"
          emptyTitle="Belum ada data analitik"
          emptyDescription="Belum ada laporan maupun target untuk filter yang dipilih. Ubah periode, provinsi, atau jenis penerimaan."
        >
          {null}
        </QueryState>
      ) : (
        <>
          <Scorecards data={data} />

          {query.isError && <p className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="status">Data yang tampil adalah hasil terakhir; pembaruan terbaru gagal dimuat.</p>}

          <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
            <MonthlyTrendChart data={data.monthlyTrend} amountBasis={data.filters.amountBasis} />
            <TargetVarianceChart data={data.targetVsActual.regions} />
          </div>

          <RegionComparison topRegions={data.topRegions} bottomRegions={data.bottomRegions} criterion={data.filters.rankingCriterion} />
          <ProvinceComparison data={data.crossProvinceComparison} amountBasis={data.filters.amountBasis} comparison={data.comparison.mode} />
          <PeriodComparison data={data.comparison} onModeChange={(comparison) => updateFilters({ comparison })} />
          <AnomalyList data={data.anomalies} period={data.filters.period} />
          <ForecastSection period={data.filters.period} provinceIds={values.provinceIds} revenueTypes={values.revenueTypes} />
          <ProvinceCoverage data={data.crossProvinceComparison} />
          <ReportingMatrixSection params={chosen} onSelect={setSelectedCell} />
          <ReportingDetailDrawer selection={selectedCell} revenueTypes={values.revenueTypes} onClose={() => setSelectedCell(null)} />
        </>
      )}
    </div>
  );
}
