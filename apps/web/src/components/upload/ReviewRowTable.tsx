import { ROW_EDIT_FIELDS, RowFieldInput, RowFindings, RowPosition, RowRegionEditor, RowSaveActions, rowHasError } from "./ReviewRowEditor";

import type { ReviewRowsProps } from "./ReviewRowEditor";

/** Wide-screen review layout: one table row per staged row with inline correction. */
export function ReviewRowTable(props: ReviewRowsProps) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel baris unggahan">
      <table className="w-full min-w-[1500px] text-left text-xs">
        <caption className="sr-only">Baris sementara hasil pembacaan berkas unggahan</caption>
        <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
          <tr>
            <th className="px-3 py-3 text-right">Baris</th>
            <th className="px-3 py-3">Kode / nama wilayah</th>
            {ROW_EDIT_FIELDS.map((field) => (
              <th key={field.field} className="px-3 py-3">{field.heading}</th>
            ))}
            <th className="px-3 py-3">Validasi</th>
            <th className="px-3 py-3">Aksi</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {props.rows.map((row) => (
            <tr key={row.rowId} data-excluded={row.excluded || undefined} className={rowHasError(row) ? "bg-rose-50/30 align-top dark:bg-rose-950/40" : row.excluded ? "bg-slate-50 align-top dark:bg-slate-800/60" : "align-top"}>
              <td className="px-3 py-3 min-w-24 text-right font-bold text-slate-500 dark:text-slate-400"><RowPosition row={row} /></td>
              <td className="px-3 py-3">
                <RowRegionEditor row={row} editor={props} />
              </td>
              {ROW_EDIT_FIELDS.map((field) => (
                <td key={field.field} className="px-3 py-3">
                  <RowFieldInput row={row} field={field} editor={props} />
                </td>
              ))}
              <td className="min-w-72 max-w-80 px-3 py-3">
                <RowFindings row={row} />
              </td>
              <td className="px-3 py-3">
                <RowSaveActions row={row} editor={props} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
