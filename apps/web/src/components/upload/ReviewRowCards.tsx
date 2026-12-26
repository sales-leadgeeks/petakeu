import { ROW_EDIT_FIELDS, RowFieldInput, RowFindings, RowPosition, RowRegionEditor, RowSaveActions, rowHasError } from "./ReviewRowEditor";

import type { ReviewRowsProps } from "./ReviewRowEditor";

/** Small-screen review layout: one card per staged row with the same inline correction controls as the table. */
export function ReviewRowCards(props: ReviewRowsProps) {
  return (
    <ul aria-label="Kartu baris unggahan" className="space-y-3">
      {props.rows.map((row) => (
        <li
          key={row.rowId}
          data-testid="review-row-card"
          className={`space-y-3 rounded-2xl border p-4 text-xs ${rowHasError(row) ? "border-rose-200 bg-rose-50/30 dark:border-rose-800 dark:bg-rose-950/40" : "border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"}`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-extrabold text-slate-900 dark:text-slate-100">
              {/* A place in the file already begins with "Baris". */}
              {!row.location && "Baris "}<RowPosition row={row} />
            </p>
          </div>
          <div>
            <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Kode / nama wilayah</p>
            <RowRegionEditor row={row} editor={props} />
          </div>
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            {ROW_EDIT_FIELDS.map((field) => (
              <div key={field.field}>
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400" aria-hidden="true">{field.heading}</p>
                <RowFieldInput row={row} field={field} editor={props} />
              </div>
            ))}
          </div>
          <div>
            <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Validasi</p>
            <RowFindings row={row} />
          </div>
          <div>
            <RowSaveActions row={row} editor={props} />
          </div>
        </li>
      ))}
    </ul>
  );
}
