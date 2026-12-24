import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, MapPin, BarChart3 } from "lucide-react";

import { sortRows, useSortState } from "../lib/table";
import { SortableHeader } from "../components/ui/SortableHeader";
import { Rupiah } from "../components/ui/Rupiah";
import { ProvinceMultiSelect } from "../components/reports/ProvinceMultiSelect";
import { apiClient } from "../api/client";
import { formatPeriod } from "../components/analytics/analytics-utils";
import { useAnalytics } from "../hooks/useAnalytics";
import { useChoropleth } from "../hooks/useChoropleth";
import { useRegions } from "../hooks/useRegions";
import { useReportJobs } from "../hooks/useReportJobs";
import { MyReportJobs } from "../components/reports/MyReportJobs";
import { reportPeriodLabel, reportRequestFromJob } from "../components/reports/report-job-utils";

import type { ReactNode } from "react";
import type { ToastKind } from "../components/dashboard/ToastContainer";
import type { ReportAmountBasis, ReportJob, ReportRankingCriterion, ReportRequest, ReportStatus } from "../types/report";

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

export function ReportsPage({ period, isPublic, onToast }: ReportsPageProps) {
  const queryClient = useQueryClient();
  const provincesQuery = useRegions({ level: "province" });
  // Same query (and cache entry) as /map for the header's period.
  const choropleth = useChoropleth(period, { publicMode: isPublic });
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

  const metrics = useMemo<MetricCardProps[]>(() => {
    const data = choropleth.isPlaceholderData ? undefined : choropleth.data;
    const pendingText = choropleth.isError && !choropleth.data ? "Gagal memuat" : period ? "—" : "Belum ada data";
    if (!data) {
      return [
        { title: "Total Wilayah", value: pendingText },
        { title: "Total Nominal", value: isPublic ? "Data terbatas" : pendingText },
        { title: "Potongan Wajib 15%", value: isPublic ? "Data terbatas" : pendingText },
        { title: "Setoran Bersih 85%", value: isPublic ? "Data terbatas" : pendingText }
      ];
    }
    let gross = 0;
    let cut = 0;
    for (const feature of data.features) {
      if (typeof feature.properties.value === "number") gross += feature.properties.value;
      if (typeof feature.properties.normalizedValue === "number") cut += feature.properties.normalizedValue;
    }
    return [
      { title: "Total Wilayah", value: `${data.features.length} Kab/Kota` },
      { title: "Total Nominal", value: <Rupiah value={gross} publicMode={isPublic} /> },
      { title: "Potongan Wajib 15%", value: <Rupiah value={cut} publicMode={isPublic} /> },
      { title: "Setoran Bersih 85%", value: <Rupiah value={gross - cut} publicMode={isPublic} /> }
    ];
  }, [choropleth.data, choropleth.isError, choropleth.isPlaceholderData, isPublic, period]);
  const reportJobsQuery = useReportJobs({ enabled: !isPublic });
  const [highlightedJobId, setHighlightedJobId] = useState<string | null>(null);
  const onReportQueued = (job: ReportJob) => {
    setHighlightedJobId(job.jobId);
    onToast?.("success", "Laporan dimasukkan ke antrean");
    void queryClient.invalidateQueries({ queryKey: ["report-jobs"] });
  };
  const reportMutation = useMutation({
    mutationFn: () => apiClient.createReport(reportPayload),
    onSuccess: onReportQueued
  });
  const regenerateMutation = useMutation({
    mutationFn: (job: ReportJob) => apiClient.createReport(reportRequestFromJob(job)),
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
  // Same params (and React Query cache entry) as the /map FiscalView panel.
  const analytics = useAnalytics(
    { period, from: period, to: period, provinceIds: [], ranking: "total", amountBasis: "gross" },
    { enabled: !isPublic && Boolean(period) }
  );
  // Never show the previous period's rows while the new period loads.
  const analyticsData = analytics.isPlaceholderData ? undefined : analytics.data;
  const provinceRows = useMemo(() => {
    const rows = analyticsData?.provinceComparison ?? [];
    const grossTotal = rows.reduce((sum, row) => sum + (row.grossAmount ?? 0), 0);
    return rows
      .map((row) => ({
        key: row.provinceId ?? row.provinceName,
        name: row.provinceName,
        gross: row.grossAmount,
        share: row.shareAmount,
        net: row.netAmount,
        portion: row.grossAmount !== null && grossTotal > 0 ? (row.grossAmount / grossTotal) * 100 : null
      }))
      .sort((left, right) => (right.gross ?? -1) - (left.gross ?? -1) || left.name.localeCompare(right.name));
  }, [analyticsData]);
  const { sort: provinceSort, toggleSort: toggleProvinceSort } = useSortState<ProvinceSortKey>("gross", "desc");
  const sortedProvinceRows = useMemo(
    () => sortRows(provinceRows, provinceSort.key, provinceSort.dir, (row, key) => row[key]),
    [provinceRows, provinceSort.key, provinceSort.dir]
  );
  const provinceTotals = useMemo(() => {
    let gross = 0;
    let share = 0;
    let net = 0;
    for (const row of provinceRows) {
      gross += row.gross ?? 0;
      share += row.share ?? 0;
      net += row.net ?? 0;
    }
    return { gross, share, net };
  }, [provinceRows]);
  const submitHint = reportMutation.isPending
    ? "Laporan sedang dibuat…"
    : reportPayload.regionIds.length === 0
      ? "Pilih minimal satu provinsi"
      : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs" aria-labelledby="report-builder-title">
        <div className="flex items-start justify-between gap-4">
          <div><p className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700">Generator laporan</p><h2 id="report-builder-title" className="mt-1 text-xl font-bold text-slate-900">Buat laporan terarah</h2><p className="mt-1 text-xs text-slate-500">Pilih rentang, provinsi, metrik peringkat, dan basis nominal untuk PDF atau Excel.</p></div>
          {reportMutation.data && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800" role="status">Laporan dimasukkan ke antrean</span>}
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-bold text-slate-700">Dari<input type="month" value={reportPayload.from ?? reportPayload.period} onChange={(event) => setReportPayload((current) => ({ ...current, from: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500" /></label>
          <label className="text-xs font-bold text-slate-700">Sampai<input type="month" value={reportPayload.to ?? reportPayload.period} onChange={(event) => setReportPayload((current) => ({ ...current, to: event.target.value, period: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500" /></label>
          <label className="text-xs font-bold text-slate-700">Format<select value={reportPayload.format} onChange={(event) => setReportPayload((current) => ({ ...current, format: event.target.value as ReportRequest["format"] }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"><option value="pdf">PDF</option><option value="excel">Excel</option></select></label>
          <label className="text-xs font-bold text-slate-700">Jenis laporan<select value={reportPayload.reportType} onChange={(event) => setReportPayload((current) => ({ ...current, reportType: event.target.value as ReportRequest["reportType"] }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"><option value="full">Lengkap</option><option value="executive_summary">Ringkasan eksekutif</option><option value="rankings">Peringkat</option><option value="monthly_breakdown">Rincian bulanan</option><option value="target_achievement">Pencapaian target</option><option value="missing_data_audit">Audit data hilang</option></select></label>
          <label className="text-xs font-bold text-slate-700">Peringkat<select value={reportPayload.ranking} onChange={(event) => setReportPayload((current) => ({ ...current, ranking: event.target.value as ReportRankingCriterion }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"><option value="total">Total</option><option value="monthly_average">Rata-rata bulanan</option><option value="target_achievement">Pencapaian target</option><option value="growth">Pertumbuhan</option><option value="surplus">Surplus</option><option value="deficit">Defisit</option></select></label>
          <label className="text-xs font-bold text-slate-700">Basis nominal<select value={reportPayload.amountBasis} onChange={(event) => setReportPayload((current) => ({ ...current, amountBasis: event.target.value as ReportAmountBasis }))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"><option value="gross">Bruto</option><option value="share">Bagian provinsi 15%</option><option value="net">Netto 85%</option></select></label>
          <div className="text-xs font-bold text-slate-700 sm:col-span-2">Provinsi<ProvinceMultiSelect status={provincesQuery.status} options={(provincesQuery.data ?? []).map((province) => ({ id: province.id, name: province.name }))} value={reportPayload.regionIds} onChange={(ids) => setReportPayload((current) => ({ ...current, regionIds: ids, provinceIds: ids }))} /></div>
        </div>
        {reportMutation.isError && <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800" role="alert">{reportMutation.error instanceof Error ? reportMutation.error.message : "Gagal membuat laporan."}</p>}
        <div className="mt-4 flex items-center justify-end gap-3">{submitHint && <p id="report-submit-hint" className="text-xs text-slate-500">{submitHint}</p>}<button type="button" disabled={reportMutation.isPending || reportPayload.regionIds.length === 0} aria-describedby={submitHint ? "report-submit-hint" : undefined} onClick={() => reportMutation.mutate()} className="inline-flex items-center gap-2 rounded-full bg-emerald-700 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"><Download className="h-4 w-4" aria-hidden="true" />{reportMutation.isPending ? "Menyiapkan…" : "Buat laporan"}</button></div>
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
      <div className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs transition hover:shadow-md">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-xs">
              <BarChart3 className="h-6 w-6" />
            </div>
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 font-['Outfit']">Analitik Eksekutif</span>
              <h2 className="text-xl font-bold text-slate-900 font-['Outfit']">Ringkasan Laporan & Tren Pendapatan</h2>
              <p className="mt-0.5 text-xs font-medium text-slate-500">
                Agregasi dari data unggahan terkonfirmasi, perhitungan tren multi-kuartal, dan porsi setoran daerah.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              window.print();
            }}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 transition shadow-xs shrink-0"
          >
            <Download className="h-4 w-4 text-emerald-700" />
            <span>Cetak / Ekspor Laporan</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics Cards Grid */}
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
        {metrics.map((metric) => (
          <div
            key={metric.title}
            className="group rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs transition-all duration-300 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 font-['Outfit']">{metric.title}</span>
            </div>
            <div className="mt-3 text-3xl font-extrabold tracking-tight text-slate-900 font-['Outfit']">
              {metric.value}
            </div>

          </div>
        ))}
      </div>
      <p className="-mt-3 text-xs text-slate-500">
        Kartu ringkasan memakai agregat peta yang diperbarui berkala; tabel per provinsi memakai data pembayaran terkini, sehingga totalnya dapat sedikit berbeda.
      </p>

      {/* Regional Revenue Breakdown Table (hidden for public: amounts are redacted server-side) */}
      {!isPublic && (
        <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs" aria-labelledby="province-breakdown-title">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-50 text-cyan-700 border border-cyan-200">
                <MapPin className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h3 id="province-breakdown-title" className="text-lg font-bold text-slate-900 font-['Outfit']">Rincian Realisasi Pendapatan Per Provinsi</h3>
                <p className="text-xs text-slate-500">Total, potongan Pemda, dan setoran bersih sesuai data pembayaran terkonfirmasi</p>
              </div>
            </div>
            <span className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
              PERIODE: {formatPeriod(period)}
            </span>
          </div>

          {!period ? (
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">Belum ada periode data yang dipilih.</p>
          ) : analytics.isError && !analyticsData ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800" role="alert">
              <span>Gagal memuat rincian per provinsi.</span>
              <button type="button" onClick={() => void analytics.refetch()} className="rounded-full border border-rose-300 bg-white px-3 py-1 font-bold hover:bg-rose-100">Coba lagi</button>
            </div>
          ) : !analyticsData ? (
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500" role="status">Memuat rincian per provinsi…</p>
          ) : provinceRows.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">Tidak ada data realisasi per provinsi untuk periode ini.</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-slate-50/50" tabIndex={0} aria-label="Tabel rincian realisasi per provinsi">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-100/80 text-slate-500 uppercase font-bold">
                  <tr>
                    <SortableHeader label="Provinsi" sortKey="name" sort={provinceSort} onSort={toggleProvinceSort} className="px-5 py-3.5" />
                    <SortableHeader label="Total" sortKey="gross" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5 text-right" />
                    <SortableHeader label="Potongan Pemda" sortKey="share" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5 text-right" />
                    <SortableHeader label="Setoran Bersih" sortKey="net" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5 text-right" />
                    <SortableHeader label="Pangsa" sortKey="portion" sort={provinceSort} onSort={toggleProvinceSort} firstDir="desc" className="px-5 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 text-slate-700 font-medium">
                  {sortedProvinceRows.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-100/50 transition">
                      <th scope="row" className="px-5 py-3.5 font-bold text-slate-900">{row.name}</th>
                      <td className="px-5 py-3.5 text-right font-extrabold tabular-nums text-emerald-700"><Rupiah value={row.gross} /></td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-amber-800"><Rupiah value={row.share} /></td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-cyan-800"><Rupiah value={row.net} /></td>
                      <td className="px-5 py-3.5">
                        {row.portion === null ? (
                          "—"
                        ) : (
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-20 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true">
                              <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(100, row.portion)}%` }} />
                            </div>
                            <span className="font-mono text-[11px] font-bold text-slate-500">{row.portion.toFixed(1)}%</span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 bg-slate-100/80 font-bold text-slate-900">
                  <tr data-testid="province-total-row">
                    <th scope="row" className="px-5 py-3.5">Total</th>
                    <td className="px-5 py-3.5 text-right tabular-nums"><Rupiah value={provinceTotals.gross} /></td>
                    <td className="px-5 py-3.5 text-right tabular-nums"><Rupiah value={provinceTotals.share} /></td>
                    <td className="px-5 py-3.5 text-right tabular-nums"><Rupiah value={provinceTotals.net} /></td>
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
