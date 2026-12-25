import { EyeOff, RefreshCw, RotateCcw, Save } from "lucide-react";

import { comparedFigures } from "../../lib/upload-errors";
import { Button } from "../ui/button";

import type { RevenueType } from "../../types/revenue";
import type { StagedUploadRow, UploadRowPatch, ValidationSeverity } from "../../types/upload";

/** Everything the review table and the review cards need to render and edit staged rows. */
export interface ReviewRowsProps {
  rows: StagedUploadRow[];
  draftFor: (row: StagedUploadRow) => UploadRowPatch;
  onPatch: (row: StagedUploadRow, field: keyof UploadRowPatch, value: string) => void;
  onSave: (row: StagedUploadRow) => void;
  onRetry: (row: StagedUploadRow) => void;
  /** Teach the import that the name in the file means the corrected region. */
  /** Left out for people limited to some regions: a remembered name applies to everyone. */
  onSaveAlias?: (row: StagedUploadRow) => void;
  /** Leave a row out of what is saved, or take it back in. */
  onToggleExcluded: (row: StagedUploadRow) => void;
  revenueTypes: RevenueType[];
  aliasStatus: Record<string, string>;
  saveErrorRowId: string | null;
  conflictRowId: string | null;
  savePending: boolean;
}

export function findingClasses(severity: ValidationSeverity): string {
  if (severity === "error") return "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300";
  if (severity === "warning") return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300";
  return "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300";
}

export function rowHasError(row: StagedUploadRow): boolean {
  return !row.excluded && row.findings.some((finding) => finding.severity === "error");
}

export function RowInput({
  label,
  value,
  onChange,
  type = "text",
  disabled = false
}: {
  label: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  /** `amount` is free text, so that "1.500.000,50" can be typed the way it is written. */
  type?: "text" | "month" | "amount";
  disabled?: boolean;
}) {
  return (
    <label className="block min-w-32">
      <span className="sr-only">{label}</span>
      <input
        aria-label={label}
        type={type === "month" ? "month" : "text"}
        inputMode={type === "amount" ? "decimal" : undefined}
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800"
      />
    </label>
  );
}

type EditableField = "province" | "period" | "revenueType" | "grossAmount" | "shareAmount" | "netAmount" | "targetAmount";

/** Editable columns after the region name, in table order. `heading` is the table/card label. */
export const ROW_EDIT_FIELDS: ReadonlyArray<{ field: EditableField; heading: string; inputLabel: string; type: "text" | "month" | "amount" | "type" }> = [
  { field: "province", heading: "Provinsi", inputLabel: "Provinsi", type: "text" },
  { field: "period", heading: "Periode", inputLabel: "Periode", type: "month" },
  { field: "revenueType", heading: "Jenis", inputLabel: "Jenis penerimaan", type: "type" },
  { field: "grossAmount", heading: "Bruto", inputLabel: "Nominal bruto", type: "amount" },
  { field: "shareAmount", heading: "Bagian Provinsi", inputLabel: "Bagian provinsi", type: "amount" },
  { field: "netAmount", heading: "Netto", inputLabel: "Nominal netto", type: "amount" },
  { field: "targetAmount", heading: "Target", inputLabel: "Target", type: "amount" }
];

const amountFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });

function storedText(row: StagedUploadRow, field: EditableField): string {
  const value = row[field];
  return typeof value === "number" ? amountFormat.format(value) : value ?? "";
}

export function RowFieldInput({ row, field, editor }: { row: StagedUploadRow; field: (typeof ROW_EDIT_FIELDS)[number]; editor: ReviewRowsProps }) {
  const draft = editor.draftFor(row)[field.field];
  const label = `${field.inputLabel} baris ${row.rowNumber}`;
  const value = draft === undefined ? storedText(row, field.field) : draft ?? "";
  if (field.type === "type") {
    const unknown = row.findings.some((finding) => finding.code === "unknown_revenue_type");
    const stored = unknown ? row.revenueTypeRaw ?? "" : row.revenueTypeRaw === null ? "" : row.revenueType ?? "";
    return (
      <select
        aria-label={label}
        value={draft ?? stored}
        disabled={row.excluded}
        onChange={(event) => editor.onPatch(row, field.field, event.target.value)}
        className="w-full min-w-24 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800"
      >
        {/* What the file says when it is not one of the types, so that choosing any of them is a change. */}
        {stored === "" && <option value="">Setoran (bawaan)</option>}
        {unknown && stored !== "" && <option value={stored}>{stored} (tidak dikenal)</option>}
        {editor.revenueTypes.map((type) => (
          <option key={type.code} value={type.code}>{type.name}</option>
        ))}
      </select>
    );
  }
  return <RowInput label={label} type={field.type} value={value} disabled={row.excluded} onChange={(next) => editor.onPatch(row, field.field, next)} />;
}

/** Region code, editable region name, and the shortcut that remembers a correction for later files. */
export function RowRegionEditor({ row, editor }: { row: StagedUploadRow; editor: ReviewRowsProps }) {
  const draft = editor.draftFor(row);
  const corrected = row.regionId !== null && row.regionInFile !== null && row.regionRaw !== row.regionInFile;
  return (
    <>
      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{row.regionCode ?? "—"}</p>
      <RowInput
        label={`Nama wilayah baris ${row.rowNumber}`}
        value={draft.regionName === undefined ? row.regionName ?? row.regionRaw : draft.regionName}
        disabled={row.excluded}
        onChange={(value) => editor.onPatch(row, "regionName", value)}
      />
      {editor.onSaveAlias && corrected && !editor.aliasStatus[row.rowId] && (
        <button type="button" className="mt-1 text-left text-[10px] font-bold text-cyan-700 underline dark:text-cyan-300" onClick={() => editor.onSaveAlias?.(row)}>
          Ingat “{row.regionInFile}” sebagai {row.regionName}
        </button>
      )}
      {editor.aliasStatus[row.rowId] && <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">{editor.aliasStatus[row.rowId]}</p>}
    </>
  );
}

/** The row number in Excel, or the sheet, row and column when one line of the file holds several amounts. */
export function RowPosition({ row }: { row: StagedUploadRow }) {
  return row.location ? (
    <span className="font-sans text-[11px] font-semibold">{row.location}</span>
  ) : (
    <span className="font-mono tabular-nums">{row.rowNumber}</span>
  );
}

export function RowFindings({ row }: { row: StagedUploadRow }) {
  if (row.excluded) return <span className="font-bold text-slate-600 dark:text-slate-300">Diabaikan; tidak akan disimpan</span>;
  if (row.findings.length === 0) return <span className="text-emerald-700 dark:text-emerald-300">{row.unchanged ? "Sudah tersimpan, tidak berubah" : "Valid"}</span>;
  return (
    <div className="space-y-1">
      {row.findings.map((finding) => (
        <p key={finding.findingId} className={`rounded-lg border px-2 py-1 text-[10px] ${findingClasses(finding.severity)}`}>
          {finding.message}
          {comparedFigures(finding) && <span className="block font-bold tabular-nums">{comparedFigures(finding)}</span>}
        </p>
      ))}
    </div>
  );
}

/** Per-row Simpan, retry after a failed save, and the optimistic-lock conflict notice. */
export function RowSaveActions({ row, editor }: { row: StagedUploadRow; editor: ReviewRowsProps }) {
  const draft = editor.draftFor(row);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="gap-1"
        disabled={editor.savePending || row.excluded || Object.keys(draft).length === 0}
        onClick={() => editor.onSave(row)}
        aria-label={`Simpan perubahan baris ${row.rowNumber}`}
      >
        <Save className="h-3.5 w-3.5" aria-hidden="true" />Simpan
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="mt-1 gap-1 text-slate-600 dark:text-slate-300"
        disabled={editor.savePending}
        onClick={() => editor.onToggleExcluded(row)}
        aria-label={`${row.excluded ? "Pakai lagi" : "Abaikan"} baris ${row.rowNumber}`}
      >
        {row.excluded ? <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}
        {row.excluded ? "Pakai lagi" : "Abaikan"}
      </Button>
      {editor.saveErrorRowId === row.rowId && (
        <Button type="button" size="sm" variant="ghost" className="mt-1 gap-1 text-rose-700 dark:text-rose-300" disabled={editor.savePending} onClick={() => editor.onRetry(row)}>
          <RefreshCw className={`h-3.5 w-3.5 ${editor.savePending ? "animate-spin" : ""}`} aria-hidden="true" />Coba lagi
        </Button>
      )}
      {editor.conflictRowId === row.rowId && (
        <p className="mt-1 max-w-40 text-[10px] text-amber-800 dark:text-amber-300" role="alert">
          Perubahan Anda dipertahankan. Baris terbaru sudah dimuat; simpan ulang untuk menerapkan perubahan.
        </p>
      )}
    </>
  );
}
