import { useEffect, useMemo, useState } from "react";
import { Search, TriangleAlert } from "lucide-react";

import { Rupiah } from "../ui/Rupiah";
import { SortableHeader } from "../ui/SortableHeader";
import { TablePagination } from "../ui/TablePagination";
import { paginate, sortRows, useSortState } from "../../lib/table";
import { REPORTING_STATUS_LABELS, UNPUBLISHED_LABEL } from "../../lib/labels";
import { QueryState, queryStateProps } from "../ui/QueryState";
import { useReportingMatrix } from "../../hooks/useAnalytics";

import { formatPeriod } from "./analytics-utils";
import { AnalyticsSection } from "./AnalyticsSection";

import type { AnalyticsOverviewParams, AnalyticsReportingCell, AnalyticsReportingMatrix, AnalyticsReportingRow, ReportingStatus } from "../../types/analytics";

export const REPORTING_MATRIX_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 200;

export interface SelectedReportingCell {
  regionId: string;
  regionName: string;
  period: string;
  cell: AnalyticsReportingCell;
}

const STATUS_RANK: Record<ReportingStatus, number> = { reported: 3, delayed: 2, pending: 1, missing: 0 };

const STATUS_CLASSES: Record<ReportingStatus, string> = {
  reported: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  delayed: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  pending: "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  missing: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
};

/** What the whole row says: complete, something to check, or how many reports are missing. */
function rowStatus(cells: MatrixRow["cells"]): { label: string; tone: ReportingStatus } {
  const count = (...statuses: ReportingStatus[]) => cells.filter((cell) => cell && statuses.includes(cell.status)).length;
  const missing = count("missing", "delayed");
  if (missing > 0) return { label: `Belum ${missing}`, tone: "missing" };
  if (cells.some((cell) => cell?.hasValidationWarnings)) return { label: "Perlu dicek", tone: "delayed" };
  return count("pending") > 0 ? { label: "Menunggu", tone: "pending" } : { label: "Lengkap", tone: "reported" };
}

function StatusCell({ cell }: { cell: AnalyticsReportingCell }) {
  return (
    <span className={`relative inline-flex min-w-20 justify-center rounded-lg border px-2 py-1 text-[11px] font-bold ${STATUS_CLASSES[cell.status]} ${cell.isPublished === false ? "border-dashed" : ""}`}
      title={cell.isPublished === false ? UNPUBLISHED_LABEL : undefined}
    >
      {REPORTING_STATUS_LABELS[cell.status]}
      {cell.hasValidationWarnings && <TriangleAlert className="ml-1 h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />}
      {cell.hasNote && (
        <span
          className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-sky-500"
          data-testid="reporting-note-indicator"
          title="Ada catatan"
          aria-hidden="true"
        />
      )}
    </span>
  );
}

interface MatrixRow {
  region: AnalyticsReportingRow;
  cells: Array<AnalyticsReportingCell | undefined>;
  reportedCount: number;
  status: ReturnType<typeof rowStatus>;
}

type MatrixSortKey = "region" | "reported" | "total" | `period:${string}`;

interface ReportingMatrixProps {
  onSelect: (selection: SelectedReportingCell) => void;
}

/** Who reported which month, for the choice of the page. */
export function ReportingMatrixSection({ params, onSelect }: ReportingMatrixProps & { params: AnalyticsOverviewParams }) {
  const query = useReportingMatrix(params);
  return (
    <AnalyticsSection
      title="Matriks kepatuhan pelaporan"
      description="Status pelaporan setiap kabupaten/kota. Garis putus-putus berarti datanya belum dipublikasikan, segitiga berarti ada peringatan saat impor. Pilih satu sel untuk rinciannya."
      eyebrow="Kepatuhan"
    >
      <QueryState {...queryStateProps(query, query.data?.regions.length === 0)} loadingLabel="Memuat matriks pelaporan…" errorTitle="Matriks pelaporan belum dapat dimuat" emptyTitle="Tidak ada wilayah untuk pilihan ini">
        {query.isError && <p className="mb-3 text-xs text-amber-800 dark:text-amber-300" role="status">Matriks ini adalah hasil terakhir; pembaruannya gagal dimuat.</p>}
        {query.data && <ReportingMatrixTable data={query.data} onSelect={onSelect} />}
      </QueryState>
    </AnalyticsSection>
  );
}

export function ReportingMatrixTable({ data, onSelect }: ReportingMatrixProps & { data: AnalyticsReportingMatrix }) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const { sort, toggleSort } = useSortState<MatrixSortKey>();

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim().toLocaleLowerCase("id-ID")), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, sort.key, sort.dir, data]);

  const rows = useMemo<MatrixRow[]>(
    () =>
      data.regions.map((region) => {
        const cells = data.periods.map((period) => region.months.find((cell) => cell.period === period));
        return { region, cells, reportedCount: cells.filter((cell) => cell?.status === "reported").length, status: rowStatus(cells) };
      }),
    [data]
  );

  const visible = useMemo(() => {
    const filtered = debouncedSearch
      ? rows.filter((row) => row.region.regionName.toLocaleLowerCase("id-ID").includes(debouncedSearch))
      : rows;
    return sortRows(filtered, sort.key, sort.dir, (row, key) => {
      if (key === "region") return row.region.regionName;
      if (key === "reported") return row.reportedCount;
      if (key === "total") return row.region.total;
      const periodIndex = data.periods.indexOf(key.slice("period:".length));
      const status = row.cells[periodIndex]?.status;
      return status ? STATUS_RANK[status] : null;
    });
  }, [rows, debouncedSearch, sort.key, sort.dir, data.periods]);

  const current = paginate(visible, page, REPORTING_MATRIX_PAGE_SIZE);

  return (
    <div className="space-y-3">
      <label className="relative block max-w-sm text-xs font-bold text-slate-700 dark:text-slate-200">
        <span className="sr-only">Cari wilayah</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Cari wilayah"
          className="w-full rounded-xl border border-slate-200 bg-white py-2 dark:border-slate-700 dark:bg-slate-900 pl-9 pr-3 text-sm font-medium outline-none focus:border-emerald-500"
        />
      </label>
      <div className="max-h-[70vh] overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel matriks pelaporan">
        <table data-wide className="w-full min-w-[760px] text-left text-xs">
          <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
            <tr>
              <SortableHeader label="Wilayah" sortKey="region" sort={sort} onSort={toggleSort} className="sticky left-0 z-20 bg-slate-50 dark:bg-slate-800 px-4 py-3 font-extrabold" />
              <SortableHeader label="Terlapor" sortKey="reported" sort={sort} onSort={toggleSort} firstDir="desc" align="center" className="px-3 py-3 text-center font-extrabold" />
              {data.periods.map((period) => (
                <SortableHeader
                  key={period}
                  label={formatPeriod(period)}
                  sortKey={`period:${period}`}
                  sort={sort}
                  onSort={toggleSort}
                  firstDir="desc"
                  align="center"
                  className="px-3 py-3 text-center font-extrabold"
                />
              ))}
              <SortableHeader label="Total" sortKey="total" sort={sort} onSort={toggleSort} firstDir="desc" align="right" className="px-3 py-3 text-right font-extrabold" />
              <th scope="col" className="px-3 py-3 font-extrabold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {current.rows.length === 0 ? (
              <tr>
                <td colSpan={data.periods.length + 4} className="px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  Tidak ada wilayah yang cocok.
                </td>
              </tr>
            ) : (
              current.rows.map((row) => (
                <tr key={row.region.regionId}>
                  <th scope="row" className="sticky left-0 min-w-36 bg-white sm:min-w-52 px-4 py-3 text-left font-bold text-slate-800 dark:bg-slate-900 dark:text-slate-100">{row.region.regionName}</th>
                  <td className="px-3 py-2 text-center font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                    {row.reportedCount}/{data.periods.length}
                  </td>
                  {data.periods.map((period, index) => {
                    const cell = row.cells[index];
                    return (
                      <td key={period} className="px-3 py-2 text-center">
                        {cell ? (
                          <button
                            type="button"
                            className="rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                            onClick={() => onSelect({ regionId: row.region.regionId, regionName: row.region.regionName, period, cell })}
                            aria-label={`Lihat detail ${row.region.regionName} ${formatPeriod(period)}${cell.isPublished === false ? " (belum dipublikasikan)" : ""}${cell.hasValidationWarnings ? " (ada peringatan)" : ""}${cell.hasNote ? " (ada catatan)" : ""}`}
                          >
                            <StatusCell cell={cell} />
                          </button>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right font-semibold text-slate-900 dark:text-slate-100">{row.region.total === null ? "—" : <Rupiah value={row.region.total} />}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-bold ${STATUS_CLASSES[row.status.tone]}`}>{row.status.label}</span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <TablePagination page={current} onPageChange={setPage} label="Navigasi halaman matriks pelaporan" />
    </div>
  );
}
