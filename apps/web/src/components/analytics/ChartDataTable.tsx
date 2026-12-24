import type { ReactNode } from "react";

export interface ChartDataColumn<T> {
  key: string;
  header: string;
  /** Right-aligned tabular digits; use for amounts and percentages. */
  numeric?: boolean;
  render: (row: T) => ReactNode;
}

interface ChartDataTableProps<T> {
  caption: string;
  columns: ChartDataColumn<T>[];
  rows: T[];
  getRowKey: (row: T, index: number) => string;
}

/** Accessible tabular fallback for a chart: captioned, with column headers. */
export function ChartDataTable<T>({ caption, columns, rows, getRowKey }: ChartDataTableProps<T>) {
  return (
    <div className="max-h-80 overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full text-left text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={`px-4 py-3 font-extrabold ${column.numeric ? "text-right" : ""}`}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row, index) => (
            <tr key={getRowKey(row, index)} className="text-slate-700 dark:text-slate-300">
              {columns.map((column) =>
                column.key === columns[0].key ? (
                  <th key={column.key} scope="row" className="px-4 py-3 text-left font-bold text-slate-900 dark:text-slate-100">
                    {column.render(row)}
                  </th>
                ) : (
                  <td key={column.key} className={`px-4 py-3 font-semibold ${column.numeric ? "tabular-nums text-right" : ""}`}>
                    {column.render(row)}
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Tampilkan tabel | Grafik" switch; both buttons expose `aria-pressed`. */
export function ChartViewToggle({ showTable, onChange }: { showTable: boolean; onChange: (showTable: boolean) => void }) {
  const base = "px-3 py-1.5 text-xs font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500";
  const on = "bg-emerald-600 text-white";
  const off = "bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800";
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700" role="group" aria-label="Tampilan data">
      <button type="button" aria-pressed={showTable} className={`${base} ${showTable ? on : off}`} onClick={() => onChange(true)}>
        Tampilkan tabel
      </button>
      <button type="button" aria-pressed={!showTable} className={`${base} ${!showTable ? on : off}`} onClick={() => onChange(false)}>
        Grafik
      </button>
    </div>
  );
}
