import { Download, RefreshCw } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import { apiClient } from "../../api/client";
import { useToast } from "../../hooks/useToast";
import { saveFile } from "../../lib/download";
import { formatDateTime } from "../../lib/format";
import { paginate } from "../../lib/table";
import { useUrlFilters, type UrlFilterSpec } from "../../lib/url-filters";
import { QueryState } from "../ui/QueryState";

import { REPORT_STATUS_LABELS, REPORT_TYPE_LABELS, reportDisplayStatus, reportPeriodLabel, type ReportJobDisplayStatus } from "./report-job-utils";

import type { ReportJob, ReportStatus } from "../../types/report";

const PAGE_SIZE = 10;

type StatusFilter = "all" | ReportStatus;

const STATUS_FILTER_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "Semua" },
  { value: "queued", label: "Antrean" },
  { value: "processing", label: "Diproses" },
  { value: "completed", label: "Selesai" },
  { value: "failed", label: "Gagal" }
];

const FILTER_VALUES = new Set<string>(STATUS_FILTER_OPTIONS.map((option) => option.value));

interface JobFilters extends Record<string, string | number> {
  js: StatusFilter;
  jp: number;
}

const FILTER_SPEC: UrlFilterSpec<JobFilters> = {
  js: { default: "all", parse: (raw) => (FILTER_VALUES.has(raw) ? (raw as StatusFilter) : null) },
  jp: { default: 1, parse: (raw) => (/^\d+$/.test(raw) && Number(raw) >= 1 ? Number(raw) : null) }
};

interface MyReportJobsProps {
  jobs: ReportJob[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onRegenerate: (job: ReportJob) => void;
  regeneratingJobId?: string | null;
  highlightedJobId?: string | null;
}

const STATUS_CLASSES: Record<ReportJobDisplayStatus, string> = {
  queued: "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200",
  processing: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  completed: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  failed: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300",
  expired: "border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
};

export function MyReportJobs({
  jobs,
  isLoading,
  isError,
  onRetry,
  onRegenerate,
  regeneratingJobId,
  highlightedJobId
}: MyReportJobsProps) {
  const [filters, setFilters] = useUrlFilters(FILTER_SPEC);
  const { addToast } = useToast();
  const download = useMutation({
    mutationFn: apiClient.downloadReport,
    onSuccess: ({ file, filename }) => saveFile(file, filename),
    onError: (error) => addToast("error", error.message)
  });
  const filtered = useMemo(
    () => (filters.js === "all" ? (jobs ?? []) : (jobs ?? []).filter((job) => job.status === filters.js)),
    [jobs, filters.js]
  );
  // Bring the report that is pointed out into view, once per report: whatever the filter or page, and however far down.
  const shown = useRef<string | null>(null);
  const highlightedRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    const index = jobs?.findIndex((job) => job.jobId === highlightedJobId) ?? -1;
    if (index < 0 || shown.current === highlightedJobId) return;
    shown.current = highlightedJobId ?? null;
    setFilters({ js: "all", jp: Math.floor(index / PAGE_SIZE) + 1 });
    requestAnimationFrame(() => highlightedRow.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  }, [jobs, highlightedJobId, setFilters]);
  const page = paginate(filtered, filters.jp, PAGE_SIZE);
  const visibleJobs = page.rows;

  return (
    <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900" aria-labelledby="my-reports-title">
      <div className="mb-4">
        <h3 id="my-reports-title" className="text-lg font-bold text-slate-900 font-heading dark:text-slate-100">Laporan saya</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">Status diperbarui otomatis selama ada laporan yang sedang diproses. Menampilkan 100 pekerjaan terbaru.</p>
      </div>
      <label className="mb-3 inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
        Status
        <select
          value={filters.js}
          onChange={(event) => setFilters({ js: event.target.value as StatusFilter, jp: 1 })}
          className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium outline-none focus:border-emerald-500 dark:border-slate-700"
        >
          {STATUS_FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </label>
      <QueryState
        isLoading={isLoading && !jobs}
        isError={isError && !jobs}
        isEmpty={filtered.length === 0}
        onRetry={onRetry}
        loadingLabel="Memuat daftar laporan…"
        errorTitle="Gagal memuat daftar laporan."
        emptyTitle={jobs?.length ? "Tidak ada laporan dengan status ini." : "Belum ada laporan yang Anda minta."}
        compact
      >
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel laporan saya">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-100/80 font-bold uppercase text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
              <tr>
                <th scope="col" className="px-4 py-3">Periode</th>
                <th scope="col" className="px-4 py-3">Format</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Diminta pada</th>
                <th scope="col" className="px-4 py-3">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 font-medium text-slate-700 dark:divide-slate-700 dark:text-slate-200">
              {visibleJobs.map((job) => {
                const status = reportDisplayStatus(job);
                const periodLabel = reportPeriodLabel(job);
                const highlighted = job.jobId === highlightedJobId;
                return (
                  <tr
                    key={job.jobId}
                    data-testid="report-job-row"
                    data-status={status}
                    ref={highlighted ? highlightedRow : undefined}
                    aria-current={highlighted ? "true" : undefined}
                    className={highlighted ? "bg-emerald-50/70 dark:bg-emerald-950/40" : "hover:bg-slate-50 dark:hover:bg-slate-800"}
                  >
                    <th scope="row" className="px-4 py-3 font-bold text-slate-900 dark:text-slate-100">{periodLabel}</th>
                    <td className="px-4 py-3">
                      {job.format === "excel" ? "Excel" : "PDF"}
                      {job.scheduleName && <span className="block max-w-48 truncate text-[11px] font-semibold text-slate-600 dark:text-slate-300" title={job.scheduleName}>Jadwal: {job.scheduleName}</span>}
                      {job.templateName && <span className="block max-w-48 truncate text-[11px] font-medium text-slate-500 dark:text-slate-400" title={job.templateName}>Templat: {job.templateName}</span>}
                      {job.reportType && !job.templateName && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{REPORT_TYPE_LABELS[job.reportType] ?? "Lengkap"}</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${STATUS_CLASSES[status]}`}>
                        {REPORT_STATUS_LABELS[status]}
                      </span>
                    </td>
                    <td className="px-4 py-3">{formatDateTime(job.requestedAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {status === "completed" && (
                          <button
                            type="button"
                            onClick={() => download.mutate(job.jobId)}
                            disabled={download.isPending && download.variables === job.jobId}
                            aria-label={`Unduh laporan ${periodLabel}`}
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-3 py-1 font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            {download.isPending && download.variables === job.jobId ? "Mengunduh…" : "Unduh"}
                          </button>
                        )}
                        {status === "failed" && (
                          <span className="text-rose-700 dark:text-rose-300">{job.errorMessage ?? "Laporan gagal dibuat."}</span>
                        )}
                        {status !== "queued" && status !== "processing" && (
                          <button
                            type="button"
                            onClick={() => onRegenerate(job)}
                            disabled={regeneratingJobId === job.jobId}
                            aria-label={`Buat ulang laporan ${periodLabel}`}
                            className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-3 py-1 font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                          >
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                            Buat ulang
                          </button>
                        )}
                        {(status === "queued" || status === "processing") && <span className="text-slate-400">—</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <nav className="mt-3 flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400" aria-label="Navigasi halaman laporan">
          <span aria-live="polite">Halaman {page.page} dari {page.pageCount}</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setFilters({ jp: page.page - 1 })} disabled={page.page <= 1} className="rounded-full border border-slate-200 bg-white px-3 py-1 font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">Sebelumnya</button>
            <button type="button" onClick={() => setFilters({ jp: page.page + 1 })} disabled={page.page >= page.pageCount} className="rounded-full border border-slate-200 bg-white px-3 py-1 font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">Berikutnya</button>
          </div>
        </nav>
      </QueryState>
    </section>
  );
}
