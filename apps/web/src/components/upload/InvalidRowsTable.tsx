import { Download } from "lucide-react";

import { VALIDATION_SEVERITY_LABELS } from "../../lib/labels";
import { invalidRowsFilename, invalidRowsToCsv } from "../../lib/upload-errors";
import { Button } from "../ui/button";

import { findingClasses } from "./ReviewRowEditor";

import type { InvalidRowItem } from "../../lib/upload-errors";

export interface InvalidRowsTableProps {
  items: InvalidRowItem[];
  uploadId: string;
  className?: string;
}

function downloadCsv(items: InvalidRowItem[], uploadId: string) {
  const blob = new Blob([invalidRowsToCsv(items)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = invalidRowsFilename(uploadId);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** Every validation finding of the upload as a table (Letak / Kolom / Alasan / Tingkat) plus a CSV download. */
export function InvalidRowsTable({ items, uploadId, className = "" }: InvalidRowsTableProps) {
  return (
    <section aria-labelledby="invalid-rows-heading" className={`rounded-2xl border border-slate-200 bg-white p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="invalid-rows-heading" className="text-sm font-extrabold text-slate-900">Rincian Baris Tidak Valid</h3>
        <Button type="button" size="sm" variant="outline" className="gap-2" disabled={items.length === 0} onClick={() => downloadCsv(items, uploadId)}>
          <Download className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          Unduh CSV baris tidak valid
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">Tidak ada temuan validasi pada baris berkas ini.</p>
      ) : (
        <div className="mt-3 max-h-96 overflow-auto rounded-xl border border-slate-200" tabIndex={0} aria-label="Tabel baris tidak valid">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">Temuan validasi per baris berkas unggahan</caption>
            <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2">Letak</th>
                <th scope="col" className="px-3 py-2">Kolom</th>
                <th scope="col" className="px-3 py-2">Alasan</th>
                <th scope="col" className="px-3 py-2">Tingkat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item, index) => (
                <tr key={`${item.rowNumber}-${index}`} data-testid="invalid-row" className="align-top">
                  <td className="px-3 py-2 font-bold tabular-nums text-slate-600">{item.place}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">{item.column}</td>
                  <td className="px-3 py-2 text-slate-800">{item.message}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${findingClasses(item.severity)}`}>
                      {VALIDATION_SEVERITY_LABELS[item.severity]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
