import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, MapPin, BarChart3 } from "lucide-react";

import { sortRows, useSortState } from "../lib/table";
import { SortableHeader } from "../components/ui/SortableHeader";
import { Rupiah } from "../components/ui/Rupiah";
import { ScopeNotice } from "../components/ui/ScopeNotice";
import { ProvinceMultiSelect } from "../components/reports/ProvinceMultiSelect";
import { apiClient } from "../api/client";
import { RevenueTypeSelect } from "../components/ui/RevenueTypeSelect";
import { formatPercent, formatPeriod, portionOf } from "../components/analytics/analytics-utils";
import { useMonthOverview } from "../hooks/useAnalytics";
import { useRevenueTypeFilter } from "../hooks/useRevenueTypes";
import { useRegions } from "../hooks/useRegions";
import { useReportJobs } from "../hooks/useReportJobs";
import { MyReportJobs } from "../components/reports/MyReportJobs";
import { ReportContentSelect } from "../components/reports/ReportContentSelect";
import { ReportSchedules } from "../components/reports/ReportSchedules";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { hasMinimumRouteRole } from "../config/routes";
import { useAuth } from "../lib/auth";
import { useUrlFilters, type UrlFilterSpec } from "../lib/url-filters";
import { reportPeriodLabel } from "../components/reports/report-job-utils";
import { AMOUNT_BASIS_LABELS, RANKING_CRITERION_LABELS } from "../lib/labels";
import { formatNumber } from "../lib/format";

import type { ReactNode } from "react";
import type { ToastKind } from "../components/dashboard/ToastContainer";
import type { ReportAmountBasis, ReportJob, ReportRankingCriterion, ReportRequest, ReportStatus, ReportType } from "../types/report";

interface MetricCardProps {
  title: string;
  value: ReactNode;
}

type ProvinceSortKey = "name" | "gross" | "share" | "net" | "portion";

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

interface ReportsPageProps {
  period?: string;
  isPublic: boolean;
  onToast?: (kind: ToastKind, message: string) => void;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

type ReportsTab = "laporan" | "jadwal";
const headingClass = "text-2xl font-bold tracking-tight text-slate-900 font-heading dark:text-slate-100";

const TAB_SPEC: UrlFilterSpec<{ tab: ReportsTab; laporan: string }> = {
  tab: { default: "laporan", parse: (raw) => (raw === "jadwal" ? "jadwal" : null) },
  // The report to point out: one that was just asked for, or that a message links to.
  laporan: { default: "", parse: (raw) => (/^[\w-]{1,64}$/.test(raw) ? raw : null) }
};

/** Reports on request, and for those who may plan them, reports on a schedule. */
export function ReportsPage(props: ReportsPageProps) {
  const { role } = useAuth();
  const [{ tab, laporan }, setView] = useUrlFilters(TAB_SPEC);
  if (props.isPublic || !hasMinimumRouteRole(role, "operator")) return <ReportsOnRequest {...props} highlightedJobId={laporan} onHighlight={(jobId) => setView({ laporan: jobId })} />;
  return (
    <Tabs value={tab} onValueChange={(value) => setView({ tab: value as ReportsTab })} className="mx-auto max-w-6xl">
      <h1 className={headingClass}>Laporan</h1>
      <TabsList aria-label="Bagian laporan" className="mt-3">
        <TabsTrigger value="laporan">Laporan</TabsTrigger>
        <TabsTrigger value="jadwal">Jadwal</TabsTrigger>
      </TabsList>
      {/* Stays mounted, so that a half-filled form survives a look at the schedules. */}
      <TabsContent value="laporan" forceMount className="data-[state=inactive]:hidden">
        <ReportsOnRequest {...props} highlightedJobId={laporan} onHighlight={(jobId) => setView({ laporan: jobId })} />
      </TabsContent>
      <TabsContent value="jadwal"><ReportSchedules /></TabsContent>
    </Tabs>
  );
}

interface ReportsOnRequestProps extends ReportsPageProps {
  highlightedJobId: string;
  onHighlight: (jobId: string) => void;
}

function ReportsOnRequest({ period, isPublic, onToast, highlightedJobId, onHighlight }: ReportsOnRequestProps) {
  const { role } = useAuth();
  const queryClient = useQueryClient();
  const provincesQuery = useRegions({ level: "province" });
  const [revenueTypes, setRevenueTypes] = useRevenueTypeFilter();
  const reportPeriod = period ?? currentMonth();
  const [reportPayload, setReportPayload] = useState<ReportRequest>({
    period: reportPeriod,
    from: reportPeriod,
    to: reportPeriod,
    regionIds: [],
    format: "pdf",
    reportType: "full",
    ranking: "total",
    amountBasis: "gross"
  });
  // Follow the header's period until the user edits the range.
  useEffect(() => {
    if (!period) return;
    setReportPayload((current) => ({ ...current, period, from: period, to: period }));
  }, [period]);

  const reportJobsQuery = useReportJobs({ enabled: !isPublic });
  const onReportQueued = (job: ReportJob) => {
    onHighlight(job.jobId);
    onToast?.("success", "Laporan dimasukkan ke antrean");
    void queryClient.invalidateQueries({ queryKey: ["report-jobs"] });
  };
  const reportMutation = useMutation({
    mutationFn: () => apiClient.createReport({ ...reportPayload, revenueTypes }),
    onSuccess: onReportQueued
  });
  const regenerateMutation = useMutation({
    mutationFn: (job: ReportJob) => apiClient.repeatReport(job.jobId),
    onSuccess: onReportQueued,
    onError: (error) => onToast?.("error", errorText(error, "Gagal membuat ulang laporan."))
  });
  // Toast once when a job this page has already seen as active finishes.
  const previousStatuses = useRef(new Map<string, ReportStatus>());
  useEffect(() => {
    const jobs = reportJobsQuery.data;
    if (!jobs) return;
    const seen = previousStatuses.current;
    for (const job of jobs) {
      const before = seen.get(job.jobId);
      const wasActive = before === "queued" || before === "processing";
      if (wasActive && job.status === "completed") {
        onToast?.("success", `Laporan ${reportPeriodLabel(job)} siap diunduh`);
      } else if (wasActive && job.status === "failed") {
        onToast?.("error", `Laporan gagal: ${job.errorMessage ?? "kesalahan tidak diketahui"}`);
      }
      seen.set(job.jobId, job.status);
    }
  }, [reportJobsQuery.data, onToast]);
  // Shares its cache entry with /map.
  const analytics = useMonthOverview(period, revenueTypes, { enabled: !isPublic });
  // Never show the previous period's figures while the new period loads.
  const analyticsData = analytics.isPlaceholderData ? undefined : analytics.data;
  const kpis = analyticsData?.kpis;
  const metrics = useMemo<MetricCardProps[]>(() => {
    const amount = (value: number | null | undefined) => {
      if (isPublic) return "Data terbatas";
      if (!kpis) return analytics.isError ? "Gagal memuat" : period ? "—" : "Belum ada data";
      return value === null || value === undefined ? "Belum lapor" : <Rupiah value={value} />;
    };
    const portion = (value: number | null | undefined) => {
      const percent = portionOf(value, kpis?.grossTotal);
      return percent === null ? "" : ` (${formatPercent(percent)})`;
    };
    return [
      {
        title: "Wilayah Melapor",
        value: kpis ? `${formatNumber(kpis.reportingSubmitted)}/${formatNumber(kpis.reportingExpected)}` : amount(undefined)
      },
      { title: "Total Bruto", value: amount(kpis?.grossTotal) },
      { title: `Bagian Provinsi${portion(kpis?.shareTotal)}`, value: amount(kpis?.shareTotal) },
      { title: `Setoran Bersih${portion(kpis?.netTotal)}`, value: amount(kpis?.netTotal) }
    ];
  }, [analytics.isError, isPublic, kpis, period]);
  const provinceRows = useMemo(
    () =>
      (analyticsData?.crossProvinceComparison ?? [])
        .map((row) => ({
          key: row.provinceId ?? row.provinceName,
          name: row.provinceName,
          gross: row.grossAmount,
          share: row.shareAmount,
          net: row.netAmount,
          portion: portionOf(row.grossAmount, analyticsData?.kpis.grossTotal)
        }))
        .sort((left, right) => (right.gross ?? -1) - (left.gross ?? -1) || left.name.localeCompare(right.name)),
    [analyticsData]
  );
  const { sort: provinceSort, toggleSort: toggleProvinceSort } = useSortState<ProvinceSortKey>("gross", "desc");
  const sortedProvinceRows = useMemo(
    () => sortRows(provinceRows, provinceSort.key, provinceSort.dir, (row, key) => row[key]),
    [provinceRows, provinceSort.key, provinceSort.dir]
  );
  const submitHint = reportMutation.isPending
    ? "Laporan sedang dibuat…"
    : reportPayload.regionIds.length === 0
      ? "Pilih minimal satu provinsi"
      : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* Above the tabs for those who have them. */}
      {!hasMinimumRouteRole(role, "operator") && <h1 className={headingClass}>Laporan</h1>}
      <ScopeNotice />
      <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900" aria-labelledby="report-builder-title">
        <div className="flex items-start justify-between gap-4">
          <div><p className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 dark:text-emerald-300">Generator laporan</p><h2 id="report-builder-title" className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">Buat laporan terarah</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Pilih rentang, provinsi, metrik peringkat, dan basis nominal untuk PDF atau Excel.</p></div>
          {reportMutation.data && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" role="status">Laporan dimasukkan ke antrean</span>}
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200">Dari<input type="month" value={reportPayload.from ?? reportPayload.period} onChange={(event) => setReportPayload((current) => ({ ...current, from: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700" /></label>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200">Sampai<input type="month" value={reportPayload.to ?? reportPayload.period} onChange={(event) => setReportPayload((current) => ({ ...current, to: event.target.value, period: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700" /></label>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200">Format<select value={reportPayload.format} onChange={(event) => setReportPayload((current) => ({ ...current, format: event.target.value as ReportRequest["format"] }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700"><option value="pdf">PDF</option><option value="excel">Excel</option></select></label>
          <ReportContentSelect
            label="Jenis laporan" labelClassName="block text-xs font-bold text-slate-700 dark:text-slate-200"
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700"
            value={{ reportType: reportPayload.reportType ?? "full", templateId: reportPayload.templateId ?? null }}
            onChange={({ reportType, templateId }) => setReportPayload((current) => ({ ...current, reportType, templateId: templateId ?? undefined }))}
          />
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200">Peringkat<select value={reportPayload.ranking} onChange={(event) => setReportPayload((current) => ({ ...current, ranking: event.target.value as ReportRankingCriterion }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700">{Object.entries(RANKING_CRITERION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200">Basis nominal<select value={reportPayload.amountBasis} onChange={(event) => setReportPayload((current) => ({ ...current, amountBasis: event.target.value as ReportAmountBasis }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700">{Object.entries(AMOUNT_BASIS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <RevenueTypeSelect value={revenueTypes} onChange={setRevenueTypes} />
          <div className="text-xs font-bold text-slate-700 dark:text-slate-200">Provinsi<ProvinceMultiSelect status={provincesQuery.status} options={(provincesQuery.data ?? []).map((province) => ({ id: province.id, name: province.name }))} value={reportPayload.regionIds} onChange={(ids) => setReportPayload((current) => ({ ...current, regionIds: ids, provinceIds: ids }))} /></div>
        </div>
        {reportMutation.isError && <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300" role="alert">{reportMutation.error instanceof Error ? reportMutation.error.message : "Gagal membuat laporan."}</p>}
        <div className="mt-4 flex items-center justify-end gap-3">{submitHint && <p id="report-submit-hint" className="text-xs text-slate-500 dark:text-slate-400">{submitHint}</p>}<button type="button" disabled={reportMutation.isPending || reportPayload.regionIds.length === 0} aria-describedby={submitHint ? "report-submit-hint" : undefined} onClick={() => reportMutation.mutate()} className="inline-flex items-center gap-2 rounded-full bg-emerald-700 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"><Download className="h-4 w-4" aria-hidden="true" />{reportMutation.isPending ? "Menyiapkan…" : "Buat laporan"}</button></div>
      </section>
      {!isPublic && (
        <MyReportJobs
          jobs={reportJobsQuery.data}
          isLoading={reportJobsQuery.isLoading}
          isError={reportJobsQuery.isError}
          onRetry={() => void reportJobsQuery.refetch()}
          onRegenerate={(job) => regenerateMutation.mutate(job)}
          regeneratingJobId={regenerateMutation.isPending ? regenerateMutation.variables?.jobId : null}
          highlightedJobId={highlightedJobId}
        />
      )}
      {/* Header Banner */}
      <div className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-xs dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
              <BarChart3 className="h-6 w-6" />
            </div>
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 font-heading dark:text-emerald-300">Analitik Eksekutif</span>
              <h2 className="text-xl font-bold text-slate-900 font-heading dark:text-slate-100">Ringkasan Pendapatan</h2>
              <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                Angka bulan terpilih dari unggahan yang sudah dikonfirmasi{kpis && kpis.unpublishedRegencies > 0 ? `; ${formatNumber(kpis.unpublishedRegencies)} wilayah belum dipublikasikan` : ""}.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              window.print();
            }}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 transition shadow-xs shrink-0 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
            <span>Cetak Ringkasan</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics Cards Grid */}
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
        {metrics.map((metric) => (
          <div
            key={metric.title}
            className="group rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs transition-all duration-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 font-heading">{metric.title}</span>
            </div>
            <div className="mt-3 text-3xl font-extrabold tracking-tight text-slate-900 font-heading dark:text-slate-100">
              {metric.value}
            </div>

          </div>
        ))}
      </div>

      {/* Regional Revenue Breakdown Table (hidden for public: amounts are redacted server-side) */}
      {!isPublic && (
        <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900" aria-labelledby="province-breakdown-title">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-5 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-cyan-50 text-cyan-700 border border-cyan-200 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-800">
                <MapPin className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h3 id="province-breakdown-title" className="text-lg font-bold text-slate-900 font-heading dark:text-slate-100">Rincian Realisasi Pendapatan Per Provinsi</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Total bruto, bagian provinsi, dan setoran bersih dari kabupaten/kota yang melapor</p>
              </div>
            </div>
            <span className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full dark:text-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-800">
              PERIODE: {formatPeriod(period)}
            </span>
          </div>

          {!period ? (
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">Belum ada periode data yang dipilih.</p>
          ) : analytics.isError && !analyticsData ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300" role="alert">
              <span>Gagal memuat rincian per provinsi.</span>
              <button type="button" onClick={() => void analytics.refetch()} className="rounded-full border border-rose-300 bg-white px-3 py-1 font-bold hover:bg-rose-100 dark:border-rose-700 dark:bg-slate-900 dark:hover:bg-rose-900/50">Coba lagi</button>
            </div>
          ) : !analyticsData ? (
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400" role="status">Memuat rincian per provinsi…</p>
          ) : provinceRows.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">Tidak ada data realisasi per provinsi untuk periode ini.</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-slate-50/50 dark:border-slate-700 dark:bg-slate-800/60" tabIndex={0} aria-label="Tabel rincian realisasi per provinsi">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-100/80 text-slate-500 uppercase font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                  <tr>
                    <SortableHeader label="Provinsi" sortKey="name" sort={provinceSort} onSort={toggleProvinceSort} className="px-5 py-3.5" />
                    <SortableHeader label="Total" sortKey="gross" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5 text-right" />
                    <SortableHeader label="Bagian Provinsi" sortKey="share" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5 text-right" />
                    <SortableHeader label="Setoran Bersih" sortKey="net" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5 text-right" />
                    <SortableHeader label="Pangsa" sortKey="portion" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 text-slate-700 font-medium dark:divide-slate-700 dark:text-slate-200">
                  {sortedProvinceRows.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-100/50 transition dark:hover:bg-slate-800">
                      <th scope="row" className="px-5 py-3.5 font-bold text-slate-900 dark:text-slate-100">{row.name}</th>
                      <td className="px-5 py-3.5 text-right font-extrabold tabular-nums text-emerald-700 dark:text-emerald-300">{row.gross === null ? "Belum lapor" : <Rupiah value={row.gross} />}</td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-amber-800 dark:text-amber-300"><Rupiah value={row.share} /></td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-cyan-800 dark:text-cyan-300"><Rupiah value={row.net} /></td>
                      <td className="px-5 py-3.5">
                        {row.portion === null ? (
                          "—"
                        ) : (
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-20 rounded-full bg-slate-200 overflow-hidden dark:bg-slate-700" aria-hidden="true">
                              <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(100, row.portion)}%` }} />
                            </div>
                            <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400">{formatPercent(row.portion)}</span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 bg-slate-100/80 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                  <tr data-testid="province-total-row">
                    <th scope="row" className="px-5 py-3.5">Total</th>
                    <td className="px-5 py-3.5 text-right tabular-nums"><Rupiah value={kpis?.grossTotal} /></td>
                    <td className="px-5 py-3.5 text-right tabular-nums"><Rupiah value={kpis?.shareTotal} /></td>
                    <td className="px-5 py-3.5 text-right tabular-nums"><Rupiah value={kpis?.netTotal} /></td>
                    <td className="px-5 py-3.5" />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
