import { MERGED_AMOUNT, isBlankAmount, readAmount } from './upload-amount';
import { UploadParseError, type CellValue, type UploadSheet } from './upload-file';
import {
  canonical,
  findMonth,
  findUnit,
  findYear,
  month,
  monthOnly,
  normalizePeriod,
  readHeader,
  subjectOf,
  text,
  type Amount,
  type Header,
  type Unit,
  type ValueGroup,
} from './upload-header';

export { normalizePeriod } from './upload-header';

export const PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Title rows, logos and blank lines may precede the first table. */
const HEADER_SEARCH_ROWS = 30;
/** The importable sheet of the app's own Excel export; preferred over its presentation sheets. */
export const CANONICAL_SHEET = 'Data Impor';
const CANONICAL_SHEETS = [CANONICAL_SHEET, 'Canonical Data'];
/** For files that do not name a source, so that uploading them again replaces instead of adds. */
export const DEFAULT_SOURCE = 'Setoran';

/** Something the reader of the file should know before the rows are saved. */
export interface UploadNotice {
  code: 'amount_scaled' | 'column_ignored' | 'sheet_ignored' | 'read_as_target' | 'period_from_title' | 'maybe_cumulative';
  column: string;
  message: string;
}

export interface ParsedUploadRow {
  /** Unique within the upload. For files with one row per amount it is the row number in Excel. */
  rowNumber: number;
  /** Where the amount stands in the file, when the row number alone does not say it. */
  location: string | null;
  rawValues: Record<string, unknown>;
  provinceRaw: string;
  regionRaw: string;
  /** The name as written in the file; stays when an operator corrects `regionRaw`. */
  regionInFile?: string;
  codeBpsRaw: string;
  regionIdRaw: string;
  revenueTypeRaw: string;
  sourceRaw: string;
  periodRaw: unknown;
  /** Whole rupiah where the file could be read; otherwise the text as it is. */
  grossRaw: unknown;
  shareRaw: unknown;
  netRaw: unknown;
  targetRaw: unknown;
  /** Titles and sheet name, nearest first, for a table that does not state the revenue type itself. */
  typeHints?: string[];
  notices?: UploadNotice[];
  /** Why this line cannot be read reliably. */
  problem?: string;
}

const TOTAL_ROW = /^(grand\s*total|sub\s*total|total|jumlah|jml|rata-rata|rerata)\b/i;
const PROVINCE_ROW = /^(prop|prov|propinsi|provinsi)\b\.?\s+(.+)$/i;
const CUMULATIVE = /\b(?:kumulatif|akumulasi|akumulatif|komulatif)\b/i;
/** "s.d. Maret" without the month it started from. "Januari s.d. Maret" is a range of columns. */
const UP_TO = /(?:\bs\s?[./]\s?d\b\.?|\bsampai\s+dengan\b|\bhingga\b)/i;
const MONTH_NAME = /\b(?:januari|februari|pebruari|maret|april|mei|juni|juli|agustus|september|oktober|november|nopember|desember)\b/i;

/** One table on a sheet, with what the lines above it say. */
interface Table {
  header: Header;
  /** Rows of data, up to the titles of the next table. */
  end: number;
  context: TableContext;
}

interface TableContext {
  year: number | null | undefined;
  unit: Unit | null;
  subject: ReturnType<typeof subjectOf>;
  titles: string[];
  typeHints: string[];
}

const distinct = (row: readonly CellValue[]) => new Set(row.map(text).filter(Boolean));
const isAmount = (cell: CellValue | undefined) => cell !== undefined && typeof readAmount(cell) === 'number';

function amountColumns(header: Header): number[] {
  return [header.amounts, ...header.groups.map((group) => group.columns)].flatMap((columns) => Object.values(columns));
}

/** A line of words above or below a table, not a region's figures. */
function isNote(row: readonly CellValue[], header: Header): boolean {
  const filled = distinct(row);
  if (filled.size === 0 || filled.size > 2 || amountColumns(header).some((column) => isAmount(row[column]))) return false;
  return filled.size === 1 || header.columns.period === undefined || normalizePeriod(row[header.columns.period]) === null;
}

function findTables(sheet: UploadSheet): Table[] {
  const tables: Table[] = [];
  let titlesFrom = 0;
  let header = nextHeader(sheet, 0, HEADER_SEARCH_ROWS);
  while (header) {
    const next = nextHeader(sheet, header.firstDataRow, sheet.rows.length);
    // Lines of words directly above the next headings belong to that table.
    let end = next ? next.rowIndex : sheet.rows.length;
    while (next && end > header.firstDataRow && (distinct(sheet.rows[end - 1]).size === 0 || isNote(sheet.rows[end - 1], header))) end -= 1;

    const titles = [...new Set(sheet.rows.slice(titlesFrom, header.rowIndex).flat().map(text).filter(Boolean))];
    const notes = sheet.rows.slice(header.firstDataRow, end).filter((row) => isNote(row, header!)).flat().map(text).filter(Boolean);
    tables.push({ header, end, context: readContext(sheet, titles, notes, tables[tables.length - 1]?.context) });
    titlesFrom = end;
    header = next;
  }
  return tables;
}

function nextHeader(sheet: UploadSheet, from: number, limit: number): Header | null {
  for (let index = from; index < Math.min(sheet.rows.length, limit); index += 1) {
    const header = readHeader(sheet, index);
    if (header) return header;
  }
  return null;
}

/** What a table's own titles leave out is taken from the table above it on the same sheet. */
function readContext(sheet: UploadSheet, titles: string[], notes: string[], previous: TableContext | undefined): TableContext {
  const cumulative = titles.find((title) => CUMULATIVE.test(title));
  if (cumulative) {
    throw new UploadParseError(
      `Judul "${cumulative.slice(0, 80)}" menyebut angka kumulatif. Petakeu menyimpan angka setiap bulan, jadi gunakan berkas berisi realisasi per bulan.`,
    );
  }
  const year = findYear(titles.length > 0 || previous ? titles : [sheet.name]);
  return {
    year: year === undefined ? previous?.year ?? findYear([sheet.name]) : year,
    unit: findUnit([...titles, ...notes]) ?? previous?.unit ?? null,
    subject: subjectOf(titles) ?? previous?.subject ?? null,
    titles: titles.length > 0 ? titles : previous?.titles ?? [],
    typeHints: [...new Set([titles.join(' '), ...(previous ? [] : [sheet.name]), ...(previous?.typeHints ?? [])])].filter(Boolean).map((hint) => hint.slice(0, 500)),
  };
}

type SheetRow = Omit<ParsedUploadRow, 'rowNumber' | 'location'> & { excelRow: number; column: string | null };

/** Rejects month columns whose year is missing or changes without saying so. */
function assertDated(header: Header, { year }: TableContext): void {
  if (header.columns.year !== undefined) return;
  const undated = header.groups.filter((group) => group.monthNumber !== null && group.period === null);
  if (undated.length === 0) return;
  const ascending = undated.every((group, index) => {
    const before = undated.slice(0, index).reverse().find((other) => other.revenueType === group.revenueType);
    return !before || group.monthNumber! > before.monthNumber!;
  });
  if (!year || !ascending) {
    throw new UploadParseError(
      `Tahun untuk kolom bulan "${undated[0].label}" tidak pasti. Tulis tahunnya pada setiap judul kolom, misalnya "Jan 2026".`,
    );
  }
}

const quoted = (labels: readonly string[]) => labels.map((label) => `"${label.slice(0, 60)}"`).join(', ');

/** Columns with figures that are not imported: named in a warning, or refused when they have no title. */
function checkUnusedColumns(sheet: UploadSheet, table: Table): UploadNotice[] {
  const { header, end } = table;
  const holdsFigures = (column: number) => {
    for (let index = header.firstDataRow; index < end; index += 1) if (isAmount(sheet.rows[index][column])) return true;
    return false;
  };
  const untitled = header.untitled.filter((column) => amountColumns(header).includes(column - 1)).find(holdsFigures);
  if (untitled !== undefined) {
    throw new UploadParseError(
      `Kolom di sebelah kanan "${header.labels[untitled - 1] || header.names[untitled - 1]}" berisi angka tetapi tidak berjudul, sehingga maknanya tidak pasti. Beri judul pada setiap kolom, misalnya "Target" dan "Realisasi".`,
    );
  }
  const ignored = header.unused.filter(holdsFigures).map((column) => header.labels[column] || header.names[column]);
  return ignored.length > 0
    ? [{ code: 'column_ignored', column: 'gross_amount', message: `Kolom ${quoted([...new Set(ignored)])} berisi angka tetapi tidak dikenali, sehingga tidak diimpor` }]
    : [];
}

function parseTable(sheet: UploadSheet, table: Table): SheetRow[] {
  const { header, end, context } = table;
  const { columns } = header;
  assertDated(header, context);
  const notices = checkUnusedColumns(sheet, table);

  // ── What the titles add ─────────────────────────────────────────────────────
  let titlePeriod: string | null = null;
  if (columns.period === undefined && !header.groups.some((group) => group.monthNumber !== null)) {
    const monthNumber = findMonth(context.titles, sheet.name);
    titlePeriod = monthNumber && context.year ? month(context.year, monthNumber) : null;
    if (!titlePeriod) {
      throw new UploadParseError(`Bulan untuk data di lembar "${sheet.name}" tidak ditemukan. Tambahkan kolom Periode, atau tulis bulan dan tahunnya di atas tabel, misalnya "Bulan Januari 2026".`);
    }
    notices.push({ code: 'period_from_title', column: 'period', message: `Periode ${titlePeriod} diambil dari judul atau nama lembar` });
  }
  const upTo = context.titles.find((title) => UP_TO.test(title) && !MONTH_NAME.test(title.slice(0, title.search(UP_TO))));
  if (upTo) {
    notices.push({ code: 'maybe_cumulative', column: 'gross_amount', message: `Judul menyebut "${upTo.slice(0, 80)}". Pastikan angkanya per bulan, bukan kumulatif sejak awal tahun` });
  }

  // "TARGET PENDAPATAN 2026" above columns that only say "Jan", "Feb" or "Nominal".
  const undecided = header.groups.some((group) => group.assumed) || header.genericAmount;
  const asTarget = undecided && context.subject === 'target' && header.amounts.target === undefined;
  if (undecided && context.subject === 'both' && header.amounts.target === undefined && header.groups.every((group) => group.columns.target === undefined)) {
    throw new UploadParseError('Judul menyebut target dan realisasi, tetapi kolom nominalnya tidak menyebut yang mana. Beri judul "Target" atau "Realisasi" pada kolomnya.');
  }
  if (asTarget) notices.push({ code: 'read_as_target', column: 'target_amount', message: `Angka dibaca sebagai target, bukan realisasi, karena judul menyebut "${(context.titles.find((title) => /target/i.test(title)) ?? 'target').slice(0, 80)}"` });

  // ── Units ───────────────────────────────────────────────────────────────────
  const single = header.units.size === 1 && [...header.units.keys()].every((column) => !amountColumns(header).includes(column)) ? [...header.units.values()][0] : null;
  const unitOf = (column: number): Unit | null => {
    const own = header.units.get(column);
    if (own && context.unit && own.factor !== context.unit.factor) {
      throw new UploadParseError(`Satuan nominal tidak konsisten: "${context.unit.label}" dan "${own.label}".`);
    }
    return own ?? context.unit ?? single;
  };
  for (const unit of new Set(amountColumns(header).map(unitOf))) {
    if (!unit) continue;
    const scaled = amountColumns(header).filter((column) => unitOf(column) === unit);
    const all = scaled.length === amountColumns(header).length;
    notices.push({
      code: 'amount_scaled',
      column: 'gross_amount',
      message: `${all ? 'Nominal' : `Kolom ${quoted(scaled.map((column) => header.labels[column] || header.names[column]))}`} dikalikan ${unit.factor.toLocaleString('id-ID')} karena berkas menyebut "${unit.label}"`,
    });
  }

  // One value over several amount cells cannot say how it is divided among them.
  const cellsPerArea = new Map<string, number>();
  for (const [position, area] of sheet.merged ?? []) {
    const [row, column] = position.split(':').map(Number);
    if (row >= header.firstDataRow && row < end && amountColumns(header).includes(column)) cellsPerArea.set(area, (cellsPerArea.get(area) ?? 0) + 1);
  }
  const decimal = sheet.delimiter === ';' ? ',' : sheet.delimiter === ',' ? '.' : undefined;
  const amountAt = (row: CellValue[], rowIndex: number, column: number | undefined): unknown => {
    const value = column === undefined ? null : row[column] ?? null;
    if (column === undefined || isBlankAmount(value)) return null;
    if ((cellsPerArea.get(sheet.merged?.get(`${rowIndex}:${column}`) ?? '') ?? 0) > 1) return MERGED_AMOUNT;
    return readAmount(value, { factor: unitOf(column)?.factor, decimal });
  };

  // ── Rows ────────────────────────────────────────────────────────────────────
  const rows: SheetRow[] = [];
  let sectionProvince = '';
  for (let index = header.firstDataRow; index < end; index += 1) {
    const row = sheet.rows[index];
    const at = (column: keyof Header['columns']): string => (columns[column] === undefined ? '' : text(row[columns[column]!]));
    const filled = row.map(text).filter(Boolean);
    if (filled.length === 0) continue;
    // Column numbers under the headings ("1 2 3 4").
    if (filled.length > 2 && filled.every((value, position) => value.replace(/[()]/g, '') === String(position + 1))) continue;
    if ([at('region'), at('codeBps'), at('province'), filled[0]].some((name) => TOTAL_ROW.test(name))) continue;
    // A line that only names a province heads the kabupaten/kota below it.
    const section = PROVINCE_ROW.exec(filled[0]);
    if (section && new Set(filled).size === 1) {
      sectionProvince = section[2].trim();
      continue;
    }
    if (isNote(row, header)) continue;

    const rowYear = columns.year === undefined ? context.year : /^\d{4}$/.test(at('year')) ? Number(at('year')) : null;
    const base = {
      excelRow: index + 1,
      column: null,
      provinceRaw: at('province') || sectionProvince,
      regionRaw: at('region'),
      regionInFile: at('region'),
      codeBpsRaw: at('codeBps'),
      regionIdRaw: at('regionId'),
      revenueTypeRaw: at('type'),
      sourceRaw: at('source') || DEFAULT_SOURCE,
      rawValues: Object.fromEntries(row.map((value, column): [string, unknown] => [header.names[column] || `kolom_${column + 1}`, value instanceof Date ? text(value) : value ?? ''])),
      periodRaw: titlePeriod ?? (columns.period === undefined ? null : rowPeriod(row[columns.period] ?? null, rowYear)),
      typeHints: context.typeHints,
      ...(notices.length > 0 ? { notices } : {}),
      ...(sheet.delimiter && row.slice(header.names.length).some((cell) => text(cell) !== '')
        ? { problem: 'Baris ini memiliki lebih banyak isian daripada judul kolomnya. Nominal yang memakai koma harus diapit tanda kutip.' }
        : {}),
    } satisfies Partial<SheetRow>;
    const read = (group: ValueGroup['columns']): Record<`${Amount}Raw`, unknown> => {
      const amounts = {
        grossRaw: amountAt(row, index, group.gross), shareRaw: amountAt(row, index, group.share),
        netRaw: amountAt(row, index, group.net), targetRaw: amountAt(row, index, group.target),
      };
      return asTarget ? { ...amounts, grossRaw: null, targetRaw: amounts.grossRaw } : amounts;
    };

    if (header.groups.length === 0) {
      rows.push({ ...base, ...read(header.amounts) });
      continue;
    }
    for (const group of header.groups) {
      const amounts = read(group.columns);
      // One row per region and month: an empty month simply has no report yet.
      if (Object.values(amounts).every((value) => value === null)) continue;
      rows.push({
        ...base,
        ...amounts,
        column: group.label,
        ...(group.monthNumber ? { periodRaw: group.period ?? (rowYear ? month(rowYear, group.monthNumber) : null) } : {}),
        ...(group.revenueType ? { revenueTypeRaw: group.revenueType } : {}),
      });
    }
  }
  return rows;
}

/** The period cell, completed with the year when it holds a month only. */
function rowPeriod(value: CellValue, year: number | null | undefined): unknown {
  if (normalizePeriod(value) || !year) return value;
  const monthNumber = monthOnly(value);
  return monthNumber ? month(year, monthNumber) : value;
}

/** Finds the tables in the workbook, whatever surrounds them, and returns their data rows. */
export function parseUploadSheets(sheets: readonly UploadSheet[]): ParsedUploadRow[] {
  const visible = sheets.filter((sheet) => !sheet.hidden);
  const own = visible.find((sheet) => CANONICAL_SHEETS.includes(sheet.name));
  // The app's own export repeats its data on presentation sheets; any other workbook may spread it over several.
  const read = (own ? [own] : visible).map((sheet) => ({ sheet, tables: findTables(sheet) }));
  if (read.every(({ tables }) => tables.length === 0)) {
    throw new UploadParseError(
      'Judul kolom tidak dikenali. Berkas harus memiliki kolom wilayah (nama atau kode BPS), periode, dan nominal, atau satu kolom untuk setiap bulan.',
    );
  }
  const parsed = read
    .map(({ sheet, tables }) => ({ sheet, tables, rows: tables.flatMap((table) => parseTable(sheet, table)) }))
    .filter(({ rows }) => rows.length > 0);
  if (parsed.length === 0) throw new UploadParseError('Berkas tidak berisi baris data.');

  const skipped = read.filter(({ sheet, tables }) => tables.length === 0 && looksLikeData(sheet)).map(({ sheet }) => sheet.name);
  const fileNotices: UploadNotice[] = skipped.length > 0
    ? [{ code: 'sheet_ignored', column: 'region', message: `Lembar ${quoted(skipped)} berisi angka tetapi judul kolomnya tidak dikenali, sehingga tidak diimpor` }]
    : [];

  // The row number in Excel says enough while there is one sheet with one amount per row.
  const plain = parsed.length === 1 && parsed[0].tables.every((table) => table.header.groups.length === 0);
  let position = 0;
  return parsed.flatMap(({ sheet, rows }) =>
    rows.map(({ excelRow, column, ...row }): ParsedUploadRow => {
      position += 1;
      const notices = [...(row.notices ?? []), ...fileNotices];
      const complete = notices.length > 0 ? { ...row, notices } : row;
      if (plain) return { ...complete, rowNumber: excelRow, location: null };
      const place = [parsed.length > 1 ? `lembar ${sheet.name}` : '', `baris ${excelRow}`, column ? `kolom ${column}` : ''].filter(Boolean).join(', ');
      return { ...complete, rowNumber: position, location: place.charAt(0).toUpperCase() + place.slice(1) };
    }));
}

/** Several rows that pair words with figures: probably a table whose headings we do not know. */
function looksLikeData(sheet: UploadSheet): boolean {
  const rows = sheet.rows.filter((row) => row.some((cell) => typeof cell === 'number') && row.some((cell) => typeof cell === 'string' && /[a-z]{3}/i.test(canonical(cell))));
  return rows.length >= 2;
}
