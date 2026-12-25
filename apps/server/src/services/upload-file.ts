import ExcelJS from 'exceljs';

import { UNCALCULATED_FORMULA } from './upload-amount';
import { assertReasonableWorkbook } from './workbook-guard';

/** A cell as the spreadsheet stores it. Numbers and dates are never turned into text, which would lose their meaning. */
export type CellValue = string | number | Date | null;

export interface UploadSheet {
  name: string;
  /** Rows and cells from the first one on, so index + 1 is the row number shown in Excel. */
  rows: CellValue[][];
  /** Excel hides these from the person who made the file, so they are not imported. */
  hidden?: boolean;
  /** Lines and columns that Excel hides or filters out, from 0. */
  hiddenRows?: ReadonlySet<number>;
  hiddenColumns?: ReadonlySet<number>;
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

const MAX_COLUMNS = 400;
const MAX_ROWS = 40_000;
/** Longer texts are remarks. Many patterns look at each cell, and some take much longer for a longer text. */
const MAX_TEXT = 1000;
const shortened = (value: CellValue): CellValue => (typeof value === 'string' && value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value);

export const LEGACY_XLS_MESSAGE =
  'Format .xls lama tidak didukung. Buka berkas di Excel, pilih Simpan Sebagai "Excel Workbook (.xlsx)", lalu unggah lagi.';
export const ENCRYPTED_MESSAGE = 'Berkas dilindungi kata sandi. Hapus kata sandinya di Excel (Info > Proteksi Buku Kerja), simpan, lalu unggah lagi.';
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

/**
 * What hangs on a sheet: comments, pictures, charts, tables, links, lists to choose from. No figure is only there. ExcelJS
 * fails on some of them when another program than Excel wrote them, and makes a cell for each that a list covers.
 */
const LEFT_OUT = {
  nodes: ['dataValidations', 'hyperlinks', 'drawing', 'legacyDrawing', 'picture', 'tableParts'],
  parts: ['WorksheetRels', 'Comment', 'VmlDrawing', 'Drawing', 'DrawingRels', 'Media', 'Table'],
};

async function readXlsx(buffer: Buffer): Promise<UploadSheet[]> {
  await assertReasonableWorkbook(buffer);
  const workbook = new ExcelJS.Workbook();
  // ExcelJS has an option for the nodes of a sheet, and none for parts of the file.
  for (const part of LEFT_OUT.parts) Object.assign(workbook.xlsx, { [`_process${part}Entry`]: async () => undefined });
  try {
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0], { ignoreNodes: LEFT_OUT.nodes } as Parameters<typeof workbook.xlsx.load>[1]);
  } catch {
    throw new UploadParseError('Berkas Excel rusak, sehingga tidak dapat dibaca.');
  }
  const calculated = isCalculated(workbook);
  return workbook.worksheets.map((sheet) => {
    const rows: CellValue[][] = [];
    const merged = new Map<string, string>();
    const hiddenRows = new Set<number>();
    sheet.eachRow((row, rowNumber) => {
      const cells: CellValue[] = [];
      // Formatting can reach the last column and row of the sheet; only cells with content count.
      row.eachCell((cell, column) => {
        // A title may be merged over the full width of the sheet.
        if (column > MAX_COLUMNS && cell.isMerged && cell.master !== cell) return;
        if (column > MAX_COLUMNS) throw new UploadParseError(`Lembar "${sheet.name}" memiliki lebih dari ${MAX_COLUMNS} kolom. Hapus kolom yang bukan bagian dari tabel.`);
        if (cell.isMerged) merged.set(`${rowNumber - 1}:${column - 1}`, cell.master.address);
        const value = shortened(readCell(cell, calculated));
        if (value === null) return;
        while (cells.length < column - 1) cells.push(null);
        cells[column - 1] = value;
      });
      if (cells.length === 0) return;
      if (rowNumber > MAX_ROWS) throw new UploadParseError(`Lembar "${sheet.name}" memiliki data di bawah baris ${MAX_ROWS.toLocaleString('id-ID')}. Pisahkan berkasnya.`);
      while (rows.length < rowNumber - 1) rows.push([]);
      if (row.hidden) hiddenRows.add(rowNumber - 1);
      rows.push(cells);
    });
    const hiddenColumns = new Set((sheet.columns ?? []).flatMap((column, index) => (column.hidden ? [index] : [])));
    return { name: sheet.name, rows, merged, hiddenRows, hiddenColumns, hidden: sheet.state !== undefined && sheet.state !== 'visible' };
  });
}

/** A cell that is the heading of the regions, not a title with the word in it. */
const REGION_HEADING = /^"*(?:nama[\s_]+)?(?:kode[\s_]*\w*|(?:pemerintah[\s_]+)?(?:wilayah|daerah|pemda|kab(?:upaten)?|kota|region\w*)(?:[\s_]*(?:\/|dan|_)[\s_]*(?:kab(?:upaten)?|kota))*(?:[\s_]*(?:name|code))?)"*$/i;

/**
 * The character between the headings, which hold no figures. In lines of figures a
 * comma may be part of "1,234,567". Without such a line, the character that cuts
 * most lines into the same number of cells.
 */
function findDelimiter(content: string): string {
  const lines = content.split(/\r?\n/, 50).map((line) => line.replace(/"[^"]*"/g, '""'));
  const headings = lines.flatMap((line) => [';', '\t', ','].map((candidate) => ({ candidate, cells: line.split(candidate).map((cell) => cell.slice(0, MAX_TEXT).trim()) })))
    .filter(({ cells }) => cells.length >= 2 && cells.some((cell) => REGION_HEADING.test(cell)) && !cells.some((cell) => /^[\s\d.,]*\d[\s\d.,]*$/.test(cell) && !/^(?:19|20)\d{2}$/.test(cell)))
    .sort((a, b) => b.cells.length - a.cells.length);
  if (headings.length > 0) return headings[0].candidate;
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

function limited(csv: ReturnType<typeof parseCsv>): ReturnType<typeof parseCsv> {
  if (csv.rows.length > MAX_ROWS) throw new UploadParseError(`Berkas CSV memiliki lebih dari ${MAX_ROWS.toLocaleString('id-ID')} baris. Pisahkan berkasnya.`);
  if (csv.rows.some((row) => row.length > MAX_COLUMNS)) throw new UploadParseError(`Berkas CSV memiliki lebih dari ${MAX_COLUMNS} kolom.`);
  return csv;
}

const csvSheet = ({ rows, delimiter }: ReturnType<typeof parseCsv>): UploadSheet => ({ name: 'CSV', delimiter, rows: rows.map((row) => row.map(shortened)) });

export async function readUploadFile(buffer: Buffer): Promise<UploadSheet[]> {
  switch (detectUploadKind(buffer)) {
    case 'xlsx':
      return readXlsx(buffer);
    case 'csv':
      return [csvSheet(limited(parseCsv(buffer.toString('utf8'))))];
    case 'xls':
      // Excel wraps a workbook with a password in the old container format.
      throw new UploadParseError(buffer.includes(Buffer.from('EncryptedPackage', 'utf16le')) ? ENCRYPTED_MESSAGE : LEGACY_XLS_MESSAGE);
    default:
      throw new UploadParseError(UNKNOWN_FILE_MESSAGE);
  }
}
