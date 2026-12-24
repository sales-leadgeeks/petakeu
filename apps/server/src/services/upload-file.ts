import ExcelJS from 'exceljs';

import { UNCALCULATED_FORMULA } from './upload-amount';

/** A cell as the spreadsheet stores it. Numbers and dates are never turned into text, which would lose their meaning. */
export type CellValue = string | number | Date | null;

export interface UploadSheet {
  name: string;
  /** Rows and cells from the first one on, so index + 1 is the row number shown in Excel. */
  rows: CellValue[][];
  /** Excel hides these from the person who made the file, so they are not imported. */
  hidden?: boolean;
  /** Merged cells by "row:column" (from 0): which area they belong to. Every cell shows the area's value. */
  merged?: ReadonlyMap<string, string>;
  /** Of a text file. It has no cells beyond the header: more values than titles mean a line was split wrongly. */
  delimiter?: string;
}

/** The file itself is unusable; trying again cannot help. */
export class UploadParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadParseError';
  }
}

export type UploadKind = 'xlsx' | 'xls' | 'csv' | 'unknown';

/** Decides from the content; the name and declared type of an upload prove nothing. */
export function detectUploadKind(buffer: Buffer): UploadKind {
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return 'xlsx';
  if (buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'xls';
  if (buffer.length === 0 || buffer.subarray(0, 4096).includes(0)) return 'unknown';
  return /[,;\t]/.test(buffer.subarray(0, 4096).toString('utf8')) ? 'csv' : 'unknown';
}

export const LEGACY_XLS_MESSAGE =
  'Format .xls lama tidak didukung. Buka berkas di Excel, pilih Simpan Sebagai "Excel Workbook (.xlsx)", lalu unggah lagi.';
export const UNKNOWN_FILE_MESSAGE = 'Berkas bukan Excel (.xlsx) atau CSV yang valid.';

function cellValue(value: ExcelJS.CellValue): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'string' || value instanceof Date) return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const cell = value as unknown as Record<string, unknown>;
  if (Array.isArray(cell.richText)) {
    return cell.richText.map((part) => String((part as { text?: unknown }).text ?? '')).join('');
  }
  if ('error' in cell) return String(cell.error);
  if ('text' in cell) return cellValue(cell.text as ExcelJS.CellValue);
  return null;
}

const hasNoResult = (cell: ExcelJS.Cell) => cell.result === undefined || cell.result === null;

/** `calculated`: Excel stored results in this workbook, so a formula without one shows an empty text. */
function readCell(cell: ExcelJS.Cell, calculated: boolean): CellValue {
  const source = cell.isMerged ? cell.master : cell;
  if (source.type !== ExcelJS.ValueType.Formula) return cellValue(source.value);
  // `value` leaves out a result of 0, which is a figure like any other; `result` keeps it.
  if (hasNoResult(source)) return calculated ? null : UNCALCULATED_FORMULA;
  return cellValue(source.result as ExcelJS.CellValue);
}

/** Programs that write formulas without calculating them leave out every result; Excel leaves out none. */
function isCalculated(workbook: ExcelJS.Workbook): boolean {
  let calculated = false;
  for (const sheet of workbook.worksheets) {
    sheet.eachRow((row) => row.eachCell((cell) => {
      calculated ||= cell.type === ExcelJS.ValueType.Formula && !hasNoResult(cell);
    }));
  }
  return calculated;
}

async function readXlsx(buffer: Buffer): Promise<UploadSheet[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch {
    throw new UploadParseError('Berkas Excel rusak atau dilindungi kata sandi, sehingga tidak dapat dibaca.');
  }
  const calculated = isCalculated(workbook);
  return workbook.worksheets.map((sheet) => {
    const rows: CellValue[][] = [];
    const merged = new Map<string, string>();
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const cells: CellValue[] = [];
      for (let column = 1; column <= row.cellCount; column += 1) {
        const cell = row.getCell(column);
        if (cell.isMerged) merged.set(`${rowNumber - 1}:${column - 1}`, cell.master.address);
        cells.push(readCell(cell, calculated));
      }
      rows.push(cells);
    });
    return { name: sheet.name, rows, merged, hidden: sheet.state !== undefined && sheet.state !== 'visible' };
  });
}

/** The character that cuts most lines into the same number of cells. Titles above the table have none of them. */
function findDelimiter(content: string): string {
  const lines = content.split(/\r?\n/, 50).map((line) => line.replace(/"[^"]*"/g, ''));
  const score = (candidate: string) => {
    const counts = new Map<number, number>();
    for (const line of lines) {
      const cells = line.split(candidate).length;
      if (cells > 1) counts.set(cells, (counts.get(cells) ?? 0) + 1);
    }
    return Math.max(0, ...[...counts].map(([cells, times]) => cells * times));
  };
  return [';', '\t', ','].reduce((best, candidate) => (score(candidate) > score(best) ? candidate : best));
}

/** RFC 4180. Indonesian Excel separates with ";" because "," is its decimal sign. */
export function parseCsv(text: string): { rows: string[][]; delimiter: string } {
  const content = text.replace(/^\uFEFF/, '');
  const delimiter = findDelimiter(content);

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    if (quoted) {
      if (character !== '"') cell += character;
      else if (content[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (character === '"' && cell === '') quoted = true;
    else if (character === delimiter) {
      row.push(cell);
      cell = '';
    } else if (character === '\n') {
      rows.push([...row, cell.replace(/\r$/, '')]);
      row = [];
      cell = '';
    } else cell += character;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell.replace(/\r$/, '')]);
  return { rows, delimiter };
}

export async function readUploadFile(buffer: Buffer): Promise<UploadSheet[]> {
  switch (detectUploadKind(buffer)) {
    case 'xlsx':
      return readXlsx(buffer);
    case 'csv':
      return [{ name: 'CSV', ...parseCsv(buffer.toString('utf8')) }];
    case 'xls':
      throw new UploadParseError(LEGACY_XLS_MESSAGE);
    default:
      throw new UploadParseError(UNKNOWN_FILE_MESSAGE);
  }
}
