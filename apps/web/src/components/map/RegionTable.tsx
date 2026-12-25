import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Search, TriangleAlert } from "lucide-react";

import { ChangeValue } from "../ui/ChangeValue";
import { Rupiah } from "../ui/Rupiah";
import { SortableHeader } from "../ui/SortableHeader";
import { COMPARISON_LABELS, describeAnomaly } from "../../lib/comparison";
import { formatNumber } from "../../lib/format";
import { cn } from "../../lib/utils";
import { UNPUBLISHED_LABEL } from "../../lib/labels";
import { sortRows, useSortState } from "../../lib/table";

import { UNREPORTED_PATTERN, missingLabel } from "./region-stat";

import type { LegendItem } from "../dashboard/LegendCard";
import type { Anomaly, Comparison, ComparisonMode, ComparisonWindows } from "../../types/comparison";
import type { ChoroplethFeature } from "../../types/geo";

type RegionSortKey = "name" | "value" | "change";

interface RegionRow {
  regionId: string;
  name: string;
  province: string | null;
  reported: boolean;
  value: number | null;
  classIndex: number | null;
  unpublished: boolean;
  comparison: Comparison | null;
  anomaly: Anomaly | null;
  coverage: { reported: number; expected: number } | null;
}

export interface RegionTableProps {
  /** Features of the currently displayed choropleth (already reclassified if Jenks is on). */
  features: ChoroplethFeature[];
  legend: LegendItem[];
  selectedRegionName: string | null;
  isPublic: boolean;
  /** Enter/Space/click on a row. */
  onSelectRegion: (name: string) => void;
  /** Keyboard/pointer focus moved to a row; null when focus or the pointer leaves the table. */
  onRegionFocus: (name: string | null) => void;
  /** Optional regionId → province name lookup, shown under the name. */
  provinceNames?: Record<string, string>;
  /** Rows are provinces, and choosing one opens it. */
  provinceLevel?: boolean;
  /** Every row belongs to the same province. */
  hideProvince?: boolean;
  /** What the change is measured against; absent for the public. */
  comparison?: ComparisonWindows & { mode: ComparisonMode };
  className?: string;
}

function sortValue(row: RegionRow, key: RegionSortKey) {
  return key === "name" ? row.name : key === "value" ? row.value : row.comparison?.percentage ?? null;
}

/**
 * Accessible alternative to the choropleth canvas: one tab stop for the rows
 * (roving `tabindex`), ArrowUp/ArrowDown/Home/End to move, Enter/Space to
 * select.
 */
export function RegionTable({
  features,
  legend,
  selectedRegionName,
  isPublic,
  onSelectRegion,
  onRegionFocus,
  provinceNames,
  provinceLevel = false,
  hideProvince = false,
  comparison,
  className
}: RegionTableProps) {
  const [query, setQuery] = useState("");
  const { sort, toggleSort } = useSortState<RegionSortKey>("name", "asc");
  const [activeIndex, setActiveIndex] = useState(0);
  const rowRefs = useRef<Array<HTMLTableRowElement | null>>([]);

  const showProvince = !provinceLevel && !hideProvince;
  const rows = useMemo<RegionRow[]>(
    () =>
      features.map((feature) => ({
        regionId: feature.properties.regionId,
        name: feature.properties.name,
        province: provinceNames?.[feature.properties.regionId] || null,
        reported: feature.properties.reported,
        value: isPublic ? null : feature.properties.value ?? null,
        classIndex: feature.properties.classIndex,
        unpublished: feature.properties.isPublished === false,
        comparison: feature.properties.comparison ?? null,
        anomaly: feature.properties.anomaly ?? null,
        coverage: feature.properties.expectedRegencies === undefined ? null : { reported: feature.properties.reportedRegencies ?? 0, expected: feature.properties.expectedRegencies }
      })),
    [features, isPublic, provinceNames]
  );

  const visibleRows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("id-ID");
    const filtered = needle
      ? rows.filter(
          (row) =>
            row.name.toLocaleLowerCase("id-ID").includes(needle) ||
            (row.province ?? "").toLocaleLowerCase("id-ID").includes(needle)
        )
      : rows;
    return sortRows(filtered, sort.key, sort.dir, sortValue);
  }, [rows, query, sort.key, sort.dir]);

  const selectedIndex = visibleRows.findIndex((row) => row.name === selectedRegionName);
  // The tab stop: last focused row if still visible, else the selected row, else the first.
  const tabStop =
    activeIndex < visibleRows.length ? activeIndex : selectedIndex >= 0 ? selectedIndex : 0;

  const legendFor = (classIndex: number | null) => legend.find((item) => item.classIndex === classIndex) ?? null;

  const focusRow = (index: number) => {
    const clamped = Math.max(0, Math.min(visibleRows.length - 1, index));
    setActiveIndex(clamped);
    rowRefs.current[clamped]?.focus();
  };

  const handleRowKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, index: number, row: RegionRow) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusRow(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusRow(index - 1);
        break;
      case "Home":
        event.preventDefault();
        focusRow(0);
        break;
      case "End":
        event.preventDefault();
        focusRow(visibleRows.length - 1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        onSelectRegion(row.name);
        break;
      default:
        break;
    }
  };

  return (
    <div className={cn("flex h-full min-h-0 flex-col gap-3", className)}>
      <label className="relative block">
        <span className="sr-only">Cari wilayah</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          placeholder="Cari wilayah"
          className="min-h-11 w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </label>

      <div
        className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200/80 dark:border-slate-700"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onRegionFocus(null);
        }}
        onMouseLeave={() => onRegionFocus(null)}
      >
        <table role="grid" className="w-full text-left text-xs font-medium text-slate-600 dark:text-slate-300" data-testid="region-table">
          <caption className="sr-only">
            Daftar wilayah dan kelas realisasi. Gunakan panah atas/bawah untuk berpindah baris, Enter untuk memilih wilayah.
          </caption>
          <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:bg-slate-800 dark:text-slate-400">
            <tr>
              <SortableHeader label={provinceLevel ? "Provinsi" : "Wilayah"} sortKey="name" sort={sort} onSort={toggleSort} className="px-3 py-2.5" />
              {provinceLevel && (
                <th scope="col" className="px-3 py-2.5 text-right">
                  Melapor
                </th>
              )}
              {isPublic ? (
                <th scope="col" className="px-3 py-2.5 text-right">
                  Nilai
                </th>
              ) : (
                <SortableHeader
                  label="Nilai"
                  sortKey="value"
                  sort={sort}
                  onSort={toggleSort}
                  firstDir="desc"
                  align="right"
                  className="px-3 py-2.5 text-right"
                />
              )}
              {comparison && (
                <SortableHeader
                  label={COMPARISON_LABELS[comparison.mode].short}
                  sortKey="change"
                  sort={sort}
                  onSort={toggleSort}
                  firstDir="desc"
                  align="right"
                  className="px-3 py-2.5 text-right"
                />
              )}
              <th scope="col" className="px-3 py-2.5">
                Kelas
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400">
                  Tidak ada wilayah yang cocok.
                </td>
              </tr>
            ) : (
              visibleRows.map((row, index) => {
                const item = legendFor(row.classIndex);
                const selected = row.name === selectedRegionName;
                return (
                  <tr
                    key={row.regionId}
                    ref={(element) => {
                      rowRefs.current[index] = element;
                    }}
                    tabIndex={index === tabStop ? 0 : -1}
                    aria-selected={selected}
                    data-testid="region-row"
                    onFocus={() => {
                      setActiveIndex(index);
                      onRegionFocus(row.name);
                    }}
                    onMouseEnter={() => onRegionFocus(row.name)}
                    onClick={() => onSelectRegion(row.name)}
                    onKeyDown={(event) => handleRowKeyDown(event, index, row)}
                    className={cn(
                      "cursor-pointer transition focus:outline-none focus-visible:bg-emerald-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/50 dark:focus-visible:bg-emerald-950/40",
                      selected
                        ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    )}
                  >
                    <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-slate-100">
                      {row.name}
                      {row.unpublished && <span className="block text-[10px] font-semibold text-amber-800 dark:text-amber-300">{UNPUBLISHED_LABEL}</span>}
                      {showProvince && row.province && <span className="block text-xs font-normal text-slate-600 dark:text-slate-300">{row.province}</span>}
                      {row.anomaly && (
                        <span className="mt-0.5 flex w-fit items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" title={describeAnomaly(row.anomaly)}>
                          <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                          Tidak biasa
                          <span className="sr-only">: {describeAnomaly(row.anomaly)}</span>
                        </span>
                      )}
                    </td>
                    {provinceLevel && <td className="px-3 py-2.5 text-right tabular-nums">{row.coverage ? `${formatNumber(row.coverage.reported)}/${formatNumber(row.coverage.expected)}` : "—"}</td>}
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-800 dark:text-slate-200">
                      {row.reported ? <Rupiah value={row.value} publicMode={isPublic} /> : "—"}
                    </td>
                    {comparison && <td className="px-3 py-2.5 text-right"><ChangeValue value={row.comparison} /></td>}
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-2 whitespace-nowrap" title={item?.label}>
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-black/10"
                          style={{ background: row.classIndex === null ? UNREPORTED_PATTERN : item?.color }}
                          aria-hidden="true"
                        />
                        {/* On a phone the mark is enough; the legend explains it. */}
                        <span className="sr-only sm:not-sr-only">{row.classIndex === null ? missingLabel(isPublic) : `Kelas ${row.classIndex + 1}`}</span>
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
