import { useMemo } from "react";
import { Search } from "lucide-react";

import { useUploads } from "../../hooks/useUploads";
import { formatPeriod } from "../analytics/analytics-utils";
import { hasMinimumRouteRole } from "../../config/routes";
import { useAuth } from "../../lib/auth";
import { formatDateTime, formatNumber } from "../../lib/format";
import { APPROVAL_STATUS_LABELS, UPLOAD_STATUS_LABELS } from "../../lib/labels";
import { useUrlFilters } from "../../lib/url-filters";
import { QueryState } from "../ui/QueryState";

import { DownloadUploadFile } from "./DownloadUploadFile";
import { useReviewLayout } from "./useReviewLayout";

import type { UploadRecord, UploadStatus } from "../../types/upload";

const STATUS_KEYS = Object.keys(UPLOAD_STATUS_LABELS) as UploadStatus[];

/** One option per distinct label; several server states read the same to the user. */
const STATUS_OPTIONS: Array<{ value: UploadStatus; label: string }> = STATUS_KEYS.filter(
  (status, index) => STATUS_KEYS.findIndex((other) => UPLOAD_STATUS_LABELS[other] === UPLOAD_STATUS_LABELS[status]) === index
).map((status) => ({ value: status, label: UPLOAD_STATUS_LABELS[status] }));

const HISTORY_FILTER_SPEC = {
  status: { default: "", parse: (raw: string) => (STATUS_KEYS.includes(raw as UploadStatus) ? raw : null) },
  q: { default: "" }
};

export function uploadPeriodLabel(upload: UploadRecord): string {
  const range = upload.summary?.periodRange;
  const from = range?.from || null;
  const to = range?.to || null;
  if (!from && !to) return "—";
  if (!from || !to || from.slice(0, 7) === to.slice(0, 7)) return formatPeriod(from ?? to);
  return `${formatPeriod(from)} – ${formatPeriod(to)}`;
}

export function uploadApprovalLabel(upload: UploadRecord): string {
  if (upload.approval === undefined) return "—";
  return upload.approval && upload.approval.status !== "draft" ? APPROVAL_STATUS_LABELS[upload.approval.status] : "Belum diajukan";
}

function uploadCreatedLabel(upload: UploadRecord): string {
  const date = new Date(upload.createdAt);
  return Number.isNaN(date.getTime()) ? "—" : formatDateTime(date);
}

/** Client-side status/search filter over the (at most 100) uploads the server returns. */
export function filterUploads(uploads: UploadRecord[], status: string, query: string): UploadRecord[] {
  const needle = query.trim().toLowerCase();
  const statusLabel = status ? UPLOAD_STATUS_LABELS[status as UploadStatus] : null;
  return uploads.filter((upload) => {
    if (statusLabel && UPLOAD_STATUS_LABELS[upload.status] !== statusLabel) return false;
    if (!needle) return true;
    return [upload.filename, upload.uploadId, upload.createdByName ?? ""].some((value) => value.toLowerCase().includes(needle));
  });
}

export interface UploadHistoryProps {
  /** Resume the given upload on the Unggah tab. */
  onOpenUpload: (uploadId: string) => void;
}

export function UploadHistory({ onOpenUpload }: UploadHistoryProps) {
  const { role } = useAuth();
  const allowed = hasMinimumRouteRole(role, "operator");
  const uploadsQuery = useUploads({ enabled: allowed });
  const [filters, setFilters] = useUrlFilters(HISTORY_FILTER_SPEC);
  const layout = useReviewLayout();
  const uploads = useMemo(() => uploadsQuery.data ?? [], [uploadsQuery.data]);
  const visible = useMemo(() => filterUploads(uploads, filters.status, filters.q), [uploads, filters.status, filters.q]);
  const filtered = Boolean(filters.status || filters.q.trim());

  if (!allowed) {
    return (
      <p data-testid="upload-history-forbidden" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
        Riwayat unggahan hanya tersedia untuk operator dan admin.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
          Status
          <select
            value={filters.status}
            onChange={(event) => setFilters({ status: event.target.value })}
            className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-800 sm:w-56 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            <option value="">Semua status</option>
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="block flex-1 text-xs font-bold text-slate-600 dark:text-slate-300">
          Cari berkas
          <span className="relative mt-1 block">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={filters.q}
              placeholder="Nama berkas, ID unggahan, atau ID pengunggah"
              onChange={(event) => setFilters({ q: event.target.value })}
              className="block w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </span>
        </label>
      </div>

      <QueryState
        isLoading={uploadsQuery.isLoading}
        isError={uploadsQuery.isError}
        error={uploadsQuery.error}
        onRetry={() => void uploadsQuery.refetch()}
        isEmpty={visible.length === 0}
        loadingLabel="Memuat riwayat unggahan…"
        errorTitle="Gagal memuat riwayat unggahan."
        emptyTitle={filtered ? "Tidak ada unggahan yang cocok dengan filter." : "Belum ada unggahan."}
        emptyDescription={filtered ? "Ubah status atau kata kunci pencarian." : "Unggahan yang Anda kirim akan tampil di sini."}
      >
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Menampilkan {formatNumber(visible.length)} dari {formatNumber(uploads.length)} unggahan terbaru (maksimal 100).
        </p>
        {layout === "table" ? (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel riwayat unggahan">
            <table className="w-full min-w-[900px] text-left text-xs">
              <caption className="sr-only">Riwayat unggahan</caption>
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                <tr>
                  <th scope="col" className="px-3 py-3">Berkas</th>
                  <th scope="col" className="px-3 py-3">Status</th>
                  <th scope="col" className="px-3 py-3">Pengunggah</th>
                  <th scope="col" className="px-3 py-3">Periode</th>
                  <th scope="col" className="px-3 py-3">Persetujuan</th>
                  <th scope="col" className="px-3 py-3">Dibuat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visible.map((upload) => (
                  <tr key={upload.uploadId} data-testid="upload-history-row" className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => onOpenUpload(upload.uploadId)}>
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        className="text-left font-bold text-emerald-800 underline-offset-2 hover:underline dark:text-emerald-300"
                        aria-label={`Buka unggahan ${upload.filename}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenUpload(upload.uploadId);
                        }}
                      >
                        {upload.filename}
                      </button>
                      <p className="font-mono text-[10px] text-slate-600 dark:text-slate-300">{upload.uploadId}</p>
                      <DownloadUploadFile upload={upload} className="mt-1.5" />
                    </td>
                    <td className="px-3 py-3" data-testid="upload-history-status">{UPLOAD_STATUS_LABELS[upload.status] ?? "—"}</td>
                    <td className="px-3 py-3" data-testid="upload-history-created-by">{upload.createdByName ?? "—"}</td>
                    <td className="px-3 py-3" data-testid="upload-history-period">{uploadPeriodLabel(upload)}</td>
                    <td className="px-3 py-3" data-testid="upload-history-approval">{uploadApprovalLabel(upload)}</td>
                    <td className="px-3 py-3 tabular-nums">{uploadCreatedLabel(upload)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul aria-label="Kartu riwayat unggahan" className="space-y-3">
            {visible.map((upload) => (
              <li key={upload.uploadId} data-testid="upload-history-card" className="rounded-2xl border border-slate-200 bg-white p-4 text-xs dark:border-slate-700 dark:bg-slate-900">
                <button
                  type="button"
                  className="text-left text-sm font-bold text-emerald-800 underline-offset-2 hover:underline dark:text-emerald-300"
                  aria-label={`Buka unggahan ${upload.filename}`}
                  onClick={() => onOpenUpload(upload.uploadId)}
                >
                  {upload.filename}
                </button>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-slate-700 dark:text-slate-200">
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Status</dt>
                  <dd>{UPLOAD_STATUS_LABELS[upload.status] ?? "—"}</dd>
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Pengunggah</dt>
                  <dd className="break-words">{upload.createdByName ?? "—"}</dd>
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Periode</dt>
                  <dd>{uploadPeriodLabel(upload)}</dd>
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Persetujuan</dt>
                  <dd>{uploadApprovalLabel(upload)}</dd>
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Dibuat</dt>
                  <dd className="tabular-nums">{uploadCreatedLabel(upload)}</dd>
                </dl>
                <DownloadUploadFile upload={upload} className="mt-3" />
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
