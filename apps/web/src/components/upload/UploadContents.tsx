import { useState, type ReactNode } from "react";

import { useRevenueTypes } from "../../hooks/useRevenueTypes";
import { useUpload, useUploadRows } from "../../hooks/useUploads";
import { formatNumber } from "../../lib/format";
import { formatPeriod } from "../analytics/analytics-utils";
import { QueryState, queryStateProps } from "../ui/QueryState";
import { Rupiah } from "../ui/Rupiah";

import { DownloadUploadFile } from "./DownloadUploadFile";
import { uploadPeriodLabel } from "./UploadHistory";

import type { StagedUploadRow } from "../../types/upload";

const PAGE_SIZE = 25;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700">
      <dt className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm font-extrabold text-slate-900 dark:text-slate-100">{children}</dd>
    </div>
  );
}

const note = (row: StagedUploadRow) => (row.excluded ? "Diabaikan, tidak disimpan" : row.grossAmount === null ? "Kosong, tidak disimpan" : row.unchanged ? "Sudah tersimpan sebelumnya, tidak berubah" : null);

/** What a saved upload holds, to read only: for whoever approves it, and afterwards. */
export function UploadContents({ uploadId }: { uploadId: string }) {
  const [onlyWarnings, setOnlyWarnings] = useState(false);
  const [page, setPage] = useState(1);
  const uploadQuery = useUpload(uploadId);
  const rowsQuery = useUploadRows(uploadId, page, PAGE_SIZE, false, onlyWarnings);
  const { data: types } = useRevenueTypes();
  const upload = uploadQuery.data;
  const meta = rowsQuery.data?.meta;
  const typeName = (code: string | null) => types?.find((type) => type.code === code)?.name ?? code ?? "—";

  return (
    <QueryState {...queryStateProps(uploadQuery, false)} loadingLabel="Memuat isi unggahan…" errorTitle="Isi unggahan tidak dapat dimuat.">
      {upload && (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Fact label="Total bruto"><Rupiah value={upload.summary?.totalAmount} /></Fact>
            <Fact label="Baris terisi">{formatNumber(upload.summary?.totalRows ?? 0)}</Fact>
            <Fact label="Periode">{uploadPeriodLabel(upload)}</Fact>
            <Fact label="Peringatan">{formatNumber(upload.warningCount ?? 0)}</Fact>
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex min-h-8 items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <input type="checkbox" checked={onlyWarnings} onChange={(event) => { setOnlyWarnings(event.target.checked); setPage(1); }} className="h-4 w-4 accent-emerald-700" />
              Hanya baris dengan peringatan
            </label>
            <DownloadUploadFile upload={upload} />
          </div>
          <QueryState
            {...queryStateProps(rowsQuery, meta?.total === 0)}
            loadingLabel="Memuat baris…"
            errorTitle="Baris tidak dapat dimuat."
            emptyTitle={onlyWarnings ? "Tidak ada baris dengan peringatan." : "Berkas ini tidak memiliki baris."}
          >
            <div className="max-h-[40vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Baris yang disimpan">
              <table className="stack-table w-full text-left text-xs text-slate-700 dark:text-slate-200">
                <caption className="sr-only">Baris dari {upload.filename}</caption>
                <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-3 py-2">Wilayah</th>
                    <th scope="col" className="px-3 py-2">Periode</th>
                    <th scope="col" className="px-3 py-2">Jenis</th>
                    <th scope="col" className="px-3 py-2 text-right">Nominal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rowsQuery.data?.data.map((row) => (
                    <tr key={row.rowId} className={note(row) ? "text-slate-500 dark:text-slate-400" : ""}>
                      <th scope="row" className="px-3 py-2 font-bold">
                        {row.regionName ?? row.regionRaw ?? "—"}
                        {note(row) && <span className="block font-medium">{note(row)}</span>}
                        {row.findings.map((finding) => (
                          <span key={finding.findingId} className="block font-medium text-amber-800 dark:text-amber-300">{finding.message}</span>
                        ))}
                      </th>
                      <td data-label="Periode" className="px-3 py-2">{row.period ? formatPeriod(row.period) : "—"}</td>
                      <td data-label="Jenis" className="px-3 py-2">{typeName(row.revenueType)}</td>
                      <td data-label="Nominal" className="px-3 py-2 text-right"><Rupiah value={row.grossAmount} compact={false} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {meta && meta.totalPages > 1 && (
              <nav aria-label="Halaman baris" className="mt-2 flex items-center justify-end gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="min-h-8 rounded-full border border-slate-200 px-3 disabled:opacity-50 dark:border-slate-700">Sebelumnya</button>
                <span>Halaman {page} dari {formatNumber(meta.totalPages)}</span>
                <button type="button" disabled={page >= meta.totalPages} onClick={() => setPage(page + 1)} className="min-h-8 rounded-full border border-slate-200 px-3 disabled:opacity-50 dark:border-slate-700">Berikutnya</button>
              </nav>
            )}
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
