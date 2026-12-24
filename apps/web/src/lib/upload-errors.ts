import { VALIDATION_SEVERITY_LABELS } from "./labels";

import type { StagedUploadRow, UploadValidationFinding, ValidationSeverity } from "../types/upload";

/** Where a row stands in the file, in the words of someone looking at it in Excel. */
export function rowPlace(row: Pick<StagedUploadRow, "rowNumber" | "location">): string {
  return row.location ?? `Baris ${row.rowNumber}`;
}

export interface InvalidRowItem {
  rowNumber: number;
  place: string;
  column: string;
  code: string;
  severity: ValidationSeverity;
  message: string;
}

const SEVERITY_ORDER: Record<ValidationSeverity, number> = { error: 0, warning: 1, info: 2 };

/**
 * Flatten every validation finding of the staged rows into one list (one item per finding),
 * ordered by row number and then severity. Feed it the complete dataset (`useAllUploadRows`),
 * not a single page, so the table and the CSV cover every invalid row.
 */
export function collectInvalidRows(rows: StagedUploadRow[]): InvalidRowItem[] {
  return rows
    .flatMap((row) =>
      row.findings.map((finding) => ({
        rowNumber: row.rowNumber,
        place: rowPlace(row),
        column: finding.column && finding.column.trim() !== "" ? finding.column : "—",
        code: finding.code && finding.code.trim() !== "" ? finding.code : "—",
        severity: finding.severity,
        message: finding.message
      }))
    )
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        a.item.rowNumber - b.item.rowNumber ||
        SEVERITY_ORDER[a.item.severity] - SEVERITY_ORDER[b.item.severity] ||
        a.index - b.index
    )
    .map(({ item }) => item);
}

const CSV_DELIMITER = ";";
const CSV_HEADER = ["Letak", "Kolom", "Kode", "Tingkat", "Alasan"];

/** Quote a CSV cell; a leading = + - @ tab or CR gets an apostrophe prefix so spreadsheets never evaluate it. */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  const needsQuotes = text.includes(CSV_DELIMITER) || text.includes('"') || text.includes("\n") || text.includes("\r") || text.startsWith("'");
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Serialise invalid rows as CSV for id-ID Excel: UTF-8 BOM, `;` delimiter, CRLF line endings,
 * formula-safe cells. An empty list yields the BOM and the header row only.
 */
export function invalidRowsToCsv(items: InvalidRowItem[]): string {
  const lines = [CSV_HEADER, ...items.map((item) => [item.place, item.column, item.code, VALIDATION_SEVERITY_LABELS[item.severity], item.message])];
  return `\uFEFF${lines.map((cells) => cells.map(csvCell).join(CSV_DELIMITER)).join("\r\n")}\r\n`;
}

export function invalidRowsFilename(uploadId: string): string {
  return `baris-tidak-valid-${uploadId}.csv`;
}

const rupiah = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const amount = (value: unknown) => (typeof value === "number" ? `Rp ${rupiah.format(value)}` : "kosong");

/** The two figures a warning compares, so that nobody approves a change without seeing it. */
export function comparedFigures(finding: Pick<UploadValidationFinding, "code" | "details">): string | null {
  const { code, details } = finding;
  if (!details) return null;
  if (code === "duplicate_overwrite") return `${amount(details.existingGross)} → ${amount(details.newGross)}`;
  if (code === "share_calculation_mismatch" || code === "net_calculation_mismatch") {
    return `menurut aturan ${amount(details.expected)}, di berkas ${amount(details.provided)}`;
  }
  return null;
}
