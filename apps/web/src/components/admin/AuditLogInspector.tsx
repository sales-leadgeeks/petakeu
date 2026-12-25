import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  RefreshCw,
  Search,
  X
} from "lucide-react";

import { useAuditLogs } from "../../hooks/useAuditLogs";
import { saveFile } from "../../lib/download";
import { apiClient } from "../../api/client";
import { useUsers } from "../../hooks/useUsers";
import { useToast } from "../../hooks/useToast";
import { formatDateTime } from "../../lib/format";
import { useUrlFilters, type UrlFilterSpec } from "../../lib/url-filters";
import { QueryState } from "../ui/QueryState";

import type { AuditLogFilters, AuditLogItem } from "../../types/audit";

const PAGE_SIZE = 25;
const EXPORT_CAP = 50000;

/** Build `petakeu-audit-log-YYYYMMDD-HHmm.xlsx` with the timestamp in Asia/Jakarta. */
export function auditExportFilename(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `petakeu-audit-log-${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}.xlsx`;
}

// A type alias (not an interface) so it satisfies the `Record<string, UrlFilterValue>` constraint of useUrlFilters.
type AuditFilterForm = {
  event: string;
  action: string;
  resource: string;
  userId: string;
  from: string;
  to: string;
};

const EMPTY_FILTERS: AuditFilterForm = {
  event: "",
  action: "",
  resource: "",
  userId: "",
  from: "",
  to: ""
};

const AUDIT_FILTER_SPEC: UrlFilterSpec<AuditFilterForm & { page: number }> = {
  event: { default: "" },
  action: { default: "" },
  resource: { default: "" },
  userId: { default: "" },
  from: { default: "" },
  to: { default: "" },
  page: {
    default: 1,
    parse: (raw) => {
      const parsed = Number.parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed >= 1 ? parsed : null;
    }
  }
};

function normalizeDateTime(value: string): string | undefined {
  if (!value) return undefined;

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function toApiFilters(filters: AuditFilterForm): AuditLogFilters {
  const apiFilters: AuditLogFilters = {};

  if (filters.event.trim()) apiFilters.event = filters.event.trim();
  if (filters.action.trim()) apiFilters.action = filters.action.trim();
  if (filters.resource.trim()) apiFilters.resource = filters.resource.trim();
  if (filters.userId.trim()) apiFilters.userId = filters.userId.trim();

  const from = normalizeDateTime(filters.from);
  const to = normalizeDateTime(filters.to);
  if (from) apiFilters.from = from;
  if (to) apiFilters.to = to;

  return apiFilters;
}

function formatDetails(value: Record<string, unknown> | null): string {
  if (!value) return "Tidak ada detail tambahan";

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "Detail tidak dapat ditampilkan";
  }
}

function statusClass(statusCode: number | null): string {
  if (statusCode === null) return "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400";
  if (statusCode >= 400) return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300";
  if (statusCode >= 300) return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300";
  return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300";
}

function statusLabel(statusCode: number | null): string {
  if (statusCode === null) return "—";
  if (statusCode >= 400) return `${statusCode} gagal`;
  if (statusCode >= 300) return `${statusCode} redirect`;
  return `${statusCode} berhasil`;
}

function AuditLogRow({ item }: { item: AuditLogItem }) {
  const details = formatDetails(item.details);

  return (
    <tr className="border-t border-slate-100 align-top text-sm text-slate-700 dark:border-slate-800 dark:text-slate-200">
      <td data-label="Waktu" className="whitespace-nowrap px-4 py-4 text-xs font-medium text-slate-600 dark:text-slate-300">
        <time dateTime={item.timestamp}>{formatDateTime(item.timestamp)}</time>
      </td>
      <td className="min-w-52 px-4 py-4">
        <div className="font-semibold text-slate-900 dark:text-slate-100">{item.event}</div>
        <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono uppercase dark:border-slate-700 dark:bg-slate-800/60">{item.method}</span>
          <span>{item.action}</span>
        </div>
      </td>
      <td data-label="Pengguna" className="min-w-36 px-4 py-4">
        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100" title={item.user_id ?? undefined}>{item.user_name ?? "Tanpa akun"}</div>
        {item.ip_address && <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">{item.ip_address}</div>}
      </td>
      <td data-label="Sumber daya" className="min-w-44 px-4 py-4">
        <div className="font-medium text-slate-800 dark:text-slate-100">{item.resource ?? "—"}</div>
        {item.resource_id && <div className="mt-1 break-all font-mono text-xs text-slate-500 dark:text-slate-400">{item.resource_id}</div>}
      </td>
      <td data-label="Endpoint" className="min-w-52 px-4 py-4">
        <code className="break-all text-xs text-slate-600 dark:text-slate-300">{item.endpoint}</code>
        {item.request_id && <div className="mt-1 break-all font-mono text-[11px] text-slate-600 dark:text-slate-300">ID permintaan {item.request_id}</div>}
      </td>
      <td data-label="Hasil" className="whitespace-nowrap px-4 py-4">
        <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${statusClass(item.status_code)}`}>
          {statusLabel(item.status_code)}
        </span>
      </td>
      <td className="px-4 py-4">
        <details className="max-w-64">
          <summary className="cursor-pointer text-xs font-semibold text-emerald-800 underline decoration-emerald-300 underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:text-emerald-300">
            Lihat detail
          </summary>
          <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono">{details}</pre>
            {item.user_agent && <p className="break-words border-t border-slate-200 pt-2 dark:border-slate-700">{item.user_agent}</p>}
          </div>
        </details>
      </td>
    </tr>
  );
}

export function AuditLogInspector() {
  const users = useUsers();
  const { addToast } = useToast();
  const [urlFilters, setUrlFilters] = useUrlFilters(AUDIT_FILTER_SPEC);
  const page = urlFilters.page;
  const appliedFilters = useMemo<AuditFilterForm>(
    () => ({
      event: urlFilters.event,
      action: urlFilters.action,
      resource: urlFilters.resource,
      userId: urlFilters.userId,
      from: urlFilters.from,
      to: urlFilters.to
    }),
    [urlFilters.event, urlFilters.action, urlFilters.resource, urlFilters.userId, urlFilters.from, urlFilters.to]
  );
  const [draftFilters, setDraftFilters] = useState<AuditFilterForm>(appliedFilters);
  const setPage = (next: number | ((current: number) => number)) =>
    setUrlFilters({ page: typeof next === "function" ? next(page) : next });
  const [exporting, setExporting] = useState(false);

  const query = useAuditLogs({
    ...toApiFilters(appliedFilters),
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE
  });

  const items = query.data?.data ?? [];
  const state: "error" | "loading" | "empty" | "ready" =
    query.isError && !query.data ? "error" : query.isPending ? "loading" : items.length === 0 ? "empty" : "ready";
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activeFilterCount = useMemo(
    () => Object.values(appliedFilters).filter((value) => value.length > 0).length,
    [appliedFilters]
  );

  useEffect(() => {
    // Only clamp once data has arrived; otherwise a deep-linked page would reset to 1 while loading.
    if (query.data && page > totalPages) setUrlFilters({ page: totalPages });
  }, [page, totalPages, query.data, setUrlFilters]);

  const handleApply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setUrlFilters({ ...draftFilters, page: 1 });
  };

  const handleReset = () => {
    setDraftFilters(EMPTY_FILTERS);
    setUrlFilters({ ...EMPTY_FILTERS, page: 1 });
  };

  const updateFilter = (key: keyof AuditFilterForm, value: string) => {
    setDraftFilters((previous) => ({ ...previous, [key]: value }));
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await apiClient.exportAuditLogs(toApiFilters(appliedFilters));
      saveFile(blob, auditExportFilename());
      addToast("success", "Berkas log audit siap diunduh.");
    } catch {
      addToast("error", "Ekspor log audit gagal.");
    } finally {
      setExporting(false);
    }
  };

  const firstResult = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastResult = Math.min(page * PAGE_SIZE, total);

  return (
    <section
      aria-labelledby="audit-log-title"
      className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900"
      data-testid="audit-log-inspector"
    >
      <div className="flex flex-col gap-4 border-b border-slate-100 px-5 py-5 sm:px-7 lg:flex-row lg:items-start lg:justify-between dark:border-slate-800">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-300">Tata kelola sistem</p>
          <h1 id="audit-log-title" className="mt-1 text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Penelusuran jejak audit
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">
            Telusuri aktivitas perubahan dan akses untuk kebutuhan kepatuhan. Isian filter harus sama persis.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={exporting || total === 0}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-emerald-300 hover:text-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Ekspor Excel
        </button>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-emerald-300 hover:text-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-wait disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
          aria-label="Muat ulang log audit"
        >
          <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
          Muat ulang
        </button>
        </div>
      </div>

      {(exporting || total > EXPORT_CAP) && (
        <div className="space-y-1 px-5 pt-4 text-sm sm:px-7">
          {exporting && <p role="status" className="text-slate-600 dark:text-slate-300">Menyiapkan berkas…</p>}
          {total > EXPORT_CAP && (
            <p className="text-amber-800 dark:text-amber-300">Hanya 50.000 log terbaru yang diekspor; persempit filter untuk hasil lengkap.</p>
          )}
        </div>
      )}

      <form onSubmit={handleApply} className="border-b border-slate-100 bg-slate-50/70 px-5 py-5 sm:px-7 dark:border-slate-800 dark:bg-slate-800/60" aria-label="Filter log audit">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
            <Filter className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
            Filter audit
          </div>
          {activeFilterCount > 0 && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300" aria-live="polite">
              {activeFilterCount} filter aktif
            </span>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300" htmlFor="audit-event">
            Peristiwa
            <input
              id="audit-event"
              value={draftFilters.event}
              onChange={(event) => updateFilter("event", event.target.value)}
              placeholder="upload.created"
              className="mt-1.5 min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300" htmlFor="audit-action">
            Aksi
            <input
              id="audit-action"
              value={draftFilters.action}
              onChange={(event) => updateFilter("action", event.target.value)}
              placeholder="upload atau export"
              className="mt-1.5 min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300" htmlFor="audit-resource">
            Sumber daya
            <input
              id="audit-resource"
              value={draftFilters.resource}
              onChange={(event) => updateFilter("resource", event.target.value)}
              placeholder="upload atau report"
              className="mt-1.5 min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300" htmlFor="audit-user-id">
            Pengguna
            <select
              id="audit-user-id"
              value={draftFilters.userId}
              onChange={(event) => updateFilter("userId", event.target.value)}
              className="mt-1.5 min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="">Semua pengguna</option>
              {draftFilters.userId && !users.data?.some((user) => user.id === draftFilters.userId) && (
                <option value={draftFilters.userId}>{draftFilters.userId}</option>
              )}
              {users.data?.map((user) => (
                <option key={user.id} value={user.id}>{user.name} ({user.email})</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300" htmlFor="audit-from">
            Dari waktu
            <span className="relative mt-1.5 block">
              <CalendarClock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                id="audit-from"
                type="datetime-local"
                value={draftFilters.from}
                onChange={(event) => updateFilter("from", event.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm font-normal text-slate-800 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </span>
          </label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300" htmlFor="audit-to">
            Sampai waktu
            <span className="relative mt-1.5 block">
              <CalendarClock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                id="audit-to"
                type="datetime-local"
                value={draftFilters.to}
                onChange={(event) => updateFilter("to", event.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm font-normal text-slate-800 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </span>
          </label>
        </div>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            Bersihkan
          </button>
          <button
            type="submit"
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            Terapkan filter
          </button>
        </div>
      </form>

      {query.isError && query.data && (
        <p className="mx-5 mt-5 text-sm text-amber-800 sm:mx-7 dark:text-amber-300" role="status">
          Data terbaru gagal dimuat; menampilkan data sebelumnya.
        </p>
      )}

      {state !== "ready" ? (
        <QueryState
          isLoading={state === "loading"}
          isError={state === "error"}
          error={query.error}
          isEmpty={state === "empty"}
          onRetry={() => void query.refetch()}
          loadingLabel="Memuat log audit…"
          errorTitle="Log audit tidak dapat dimuat."
          emptyTitle="Tidak ada log yang cocok."
          emptyDescription="Coba ubah filter peristiwa, pengguna, sumber daya, atau rentang waktu."
        >
          {null}
        </QueryState>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} aria-label="Tabel log audit" aria-busy={query.isFetching}>
          <table className="stack-table w-full sm:min-w-[1100px] border-collapse text-left">
            <caption className="sr-only">Daftar log audit yang dapat difilter berdasarkan peristiwa, aksi, sumber daya, pengguna, dan waktu</caption>
            <thead className="bg-white text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 dark:bg-slate-900">
              <tr>
                <th className="whitespace-nowrap px-4 py-4" scope="col">Waktu</th>
                <th className="whitespace-nowrap px-4 py-4" scope="col">Peristiwa / aksi</th>
                <th className="whitespace-nowrap px-4 py-4" scope="col">Pengguna</th>
                <th className="whitespace-nowrap px-4 py-4" scope="col">Sumber daya</th>
                <th className="whitespace-nowrap px-4 py-4" scope="col">Endpoint</th>
                <th className="whitespace-nowrap px-4 py-4" scope="col">Hasil</th>
                <th className="whitespace-nowrap px-4 py-4" scope="col">Detail</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => <AuditLogRow key={item.id} item={item} />)}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-7 dark:border-slate-800">
        <p className="text-slate-500 dark:text-slate-400" aria-live="polite">
          {query.isFetching && !query.isPending ? "Memperbarui… " : ""}
          Menampilkan <span className="font-bold text-slate-700 dark:text-slate-200">{firstResult}–{lastResult}</span> dari <span className="font-bold text-slate-700 dark:text-slate-200">{total}</span> log
        </p>
        <nav className="flex items-center gap-2" aria-label="Navigasi halaman audit">
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={page <= 1 || query.isFetching}
            aria-label="Halaman audit sebelumnya"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:border-emerald-300 hover:text-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="min-w-24 text-center text-xs font-bold text-slate-600 dark:text-slate-300">Halaman {page} dari {totalPages}</span>
          <button
            type="button"
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            disabled={page >= totalPages || query.isFetching}
            aria-label="Halaman audit berikutnya"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:border-emerald-300 hover:text-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </nav>
      </div>
    </section>
  );
}
