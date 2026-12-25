import { SECTION_TITLES } from '../reports/report-sections';
import { fromSen, toSen } from '../utils/money';
import { PERIOD_PATTERN } from '../utils/period';

import { otherLevies, typeOfHeading, typesMentioned, withoutTypes } from './revenue-type-names';
import { MERGED_AMOUNT, isBlankAmount, readAmount } from './upload-amount';
import { UploadParseError, type CellValue, type UploadSheet } from './upload-file';
import { readHeader, type Amount, type Header, type ValueGroup } from './upload-header';
import { canonical, quoted, text } from './upload-text';
import { cumulativeIn, findMonth, findYear, month, monthOfSheet, monthOnly, normalizePeriod, subjectOf, titleContent, withoutExclusions, type Subject } from './upload-titles';
import { findUnit, type Unit } from './upload-units';

export { normalizePeriod } from './upload-titles';

export const PERIOD_REGEX = PERIOD_PATTERN;
/** Title rows, logos and blank lines may precede the first table. */
const HEADER_SEARCH_ROWS = 30;
/** The importable sheet of the app's own Excel export; preferred over its presentation sheets. */
export const CANONICAL_SHEET = 'Data Impor';
const CANONICAL_SHEETS = [CANONICAL_SHEET, 'Canonical Data'];
/** The other sheets of that export repeat the same figures. */
const PRESENTATION_SHEETS: readonly string[] = Object.values(SECTION_TITLES);
/** The first sheet of an export with a template, which gives its sheets other names and lists them below this title. */
export const COVER_SHEET = 'Sampul';
export const COVER_CONTENTS = 'Isi berkas';

function listedOnCover(sheets: readonly UploadSheet[]): string[] {
  const rows = sheets.find((sheet) => sheet.name === COVER_SHEET)?.rows ?? [];
  const start = rows.findIndex((row) => row[0] === COVER_CONTENTS);
  if (start < 0) return [];
  const names = rows.slice(start + 1).map((row, index) => (Number(row[0]) === index + 1 ? String(row[1] ?? '') : ''));
  const end = names.indexOf('');
  return [COVER_SHEET, ...(end < 0 ? names : names.slice(0, end))];
}
/** For files that do not name a source, so that uploading them again replaces instead of adds. */
export const DEFAULT_SOURCE = 'Setoran';

/** Something the reader of the file should know before the rows are saved. */
export interface UploadNotice {
  code:
    | 'amount_scaled' | 'column_ignored' | 'sheet_ignored' | 'row_ignored' | 'hidden_ignored' | 'read_as_target' | 'period_from_title' | 'type_from_title'
    | 'maybe_cumulative' | 'heading_unclear' | 'total_mismatch' | 'target_ignored' | 'sheet_repeats' | 'outside_scope';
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
  /** Titles (one per line) and sheet name, nearest first, for a table that does not state the revenue type itself. */
  typeHints?: string[];
  /** The sheet, when the file has more than one with data. */
  sheet?: string;
  /** The table has no column for revenue, so that an empty amount means nothing. */
  targetsOnly?: boolean;
  notices?: UploadNotice[];
  /** Why this line cannot be read reliably. */
  problem?: string;
}

/** The figures are there, but nothing says for which month. */
class MissingMonthError extends UploadParseError {}

const TOTAL_ROW = /^(grand\s*total|sub\s*total|total|jumlah|jml)\b/i;
const AVERAGE_ROW = /^(?:rata-?\s?rata|rerata)\b/i;
/** Totals of the rows above them. "Total wajib pajak" and "Jumlah pindahan" are about something else. */
const TOTAL_WORDS =
  /^(?:grand|sub|subtotal|grandtotal|total|jumlah|jml|seluruh(?:nya)?|semua|keseluruhan|besar|umum|akhir|penerimaan|realisasi|setoran|rp|rupiah|kabupaten|kota|kab|dan|bulan|ini|provinsi|prov|prop|[a-z]|[ivx]+|\d+)$/i;
const isPlainTotal = (value: string) => value.split(/[^a-z\d]+/i).filter(Boolean).every((word) => TOTAL_WORDS.test(word));
/** Headings of groups of regions. */
const REGION_GROUP = /\b(?:kabupaten|kota|wilayah|daerah|provinsi|karesidenan|keresidenan|eks|zona|kelompok|bakorwil|korwil|koordinator|pulau|kepulauan|regional)\b/i;
const PROVINCE_ROW = /^(prop|prov|propinsi|provinsi)\b\.?\s+(.+)$/i;
/** "A. ", "II) ", "3. " in front of the title of a part of the table. */
const ENUMERATOR = /^(?:[a-z]|[ivx]{1,4}|\d{1,2})[.)]\s*/i;

/** One table on a sheet, with what the lines above it say. */
interface Table {
  header: Header;
  /** Rows of data, up to the titles of the next table. */
  end: number;
  context: TableContext;
}

interface TableContext {
  year: number | null | undefined;
  month: number | null | undefined;
  monthFromSheet: boolean;
  /** Headings again without a title of their own, or with the same: the next page of the table above. */
  continues: boolean;
  unit: Unit | null;
  subject: Subject;
  titles: string[];
  typeHints: string[];
}

const distinct = (row: readonly CellValue[]) => new Set(row.map(text).filter(Boolean));
const isFigure = (cell: CellValue | undefined) => cell !== undefined && typeof readAmount(cell) === 'number';
/** "J U M L A H" as people space out headings. */
const unspaced = (value: string) => value.replace(/\b([a-z])\s(?=[a-z]\b)/gi, '$1');
const isTotal = (value: string) => TOTAL_ROW.test(unspaced(value));
const columnLetter = (column: number): string => (column >= 26 ? columnLetter(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26));

function amountColumns(header: Header): number[] {
  return [header.amounts, ...header.groups.map((group) => group.columns)].flatMap((columns) => Object.values(columns));
}

/** Text where a figure belongs: "1,5 M", "nihil", "#REF!". Dates and staff numbers below signatures are none. */
function attemptsAmount(value: string): boolean {
  if (/^\s*nip\b/i.test(value) || findMonth([value]) || /\b20\d{2}\b.*\b20\d{2}\b/.test(value)) return false;
  return /^#/.test(value) || /^[(\s+±~≈-]*(?:rp|idr)?[.\s]*\d/i.test(value) || /\b(?:nihil|kosong|n\/a|nol|menyusul)\b/i.test(value) || /^(?:belum|tidak ada)\b/i.test(value)
    || /\b(?:ribu|rb|juta|jt|miliar|milyar|mlr|triliun)\b/i.test(value) || /\d\s*m\b/i.test(value);
}

/** Tells names of regions from other words. Without a list of regions nothing is certain. */
export type RegionTest = (name: string) => boolean;

/** A line of words above or below a table, not a region's figures. */
function isNote(row: readonly CellValue[], header: Header, isRegion: RegionTest): boolean {
  const filled = distinct(row);
  if (filled.size === 0) return false;
  const { columns } = header;
  if (columns.region !== undefined && isRegion(text(row[columns.region]))) return false;
  const cells = amountColumns(header).map((column) => row[column] ?? null).filter((cell) => !isBlankAmount(cell));
  // One text merged over the whole line, or in a single cell.
  if (filled.size === 1) return !cells.some((cell) => isFigure(cell) || attemptsAmount(text(cell)));
  if (cells.some((cell) => isFigure(cell) || attemptsAmount(text(cell)))) return false;
  const named = [columns.codeBps, columns.regionId, columns.province].some((column) => column !== undefined && text(row[column]) !== '');
  const numbered = /^\d{1,3}\.?$/.test(text(row[0])) && columns.region !== 0;
  const dated = columns.period !== undefined && normalizePeriod(row[columns.period] ?? null) !== null;
  return !named && !numbered && !dated;
}

/** What people see in Excel. Hidden rows and columns are left out, and named when they hold amounts. */
function visiblePart(sheet: UploadSheet): { sheet: UploadSheet; notices: UploadNotice[] } {
  const { hiddenRows, hiddenColumns } = sheet;
  if (!hiddenRows?.size && !hiddenColumns?.size) return { sheet, notices: [] };
  const holds = (cells: readonly CellValue[]) => cells.some((cell) => typeof cell === 'number' || (typeof cell === 'string' && /\d{4}/.test(cell) && isFigure(cell)));
  const rows = [...(hiddenRows ?? [])].filter((index) => {
    const cells = sheet.rows[index] ?? [];
    return holds(cells) && !isNumbering(cells.map(text).filter(Boolean)) && !cells.map(text).some((cell) => isTotal(cell) || AVERAGE_ROW.test(cell));
  });
  // Codes, numbering and percentages are hidden to tidy up. Refusals belong to the visible part.
  let understood: ReadonlySet<number> = new Set();
  try {
    understood = nextHeader(sheet, 0, HEADER_SEARCH_ROWS)?.header.understood ?? understood;
  } catch (error) {
    if (!(error instanceof UploadParseError)) throw error;
  }
  const columns = [...(hiddenColumns ?? [])].filter((column) => !understood.has(column) && holds(sheet.rows.map((row) => row[column] ?? null)));
  const places = [
    rows.length > 0 ? `${rows.length} baris (mulai baris ${Math.min(...rows) + 1})` : '',
    columns.length > 0 ? `kolom ${columns.map(columnLetter).join(', ')}` : '',
  ].filter(Boolean);
  return {
    sheet: { ...sheet, rows: sheet.rows.map((row, index) => (hiddenRows?.has(index) ? [] : row.map((cell, column) => (hiddenColumns?.has(column) ? null : cell)))) },
    notices: places.length === 0 ? [] : [{
      code: 'hidden_ignored', column: 'gross_amount',
      message: `Lembar "${sheet.name}" menyembunyikan ${places.join(' dan ')} yang berisi angka, sehingga tidak diimpor. Tampilkan di Excel lalu unggah lagi bila seharusnya ikut`,
    }],
  };
}

function findTables(sheet: UploadSheet, isRegion: RegionTest): Table[] {
  const tables: Table[] = [];
  let titlesFrom = 0;
  let found = nextHeader(sheet, 0, HEADER_SEARCH_ROWS);
  while (found) {
    const { header } = found;
    const next = nextHeader(sheet, header.firstDataRow, sheet.rows.length);
    // Lines of words directly above the next headings belong to that table.
    let end = next ? next.header.titleEnd : sheet.rows.length;
    while (next && end > header.firstDataRow && (distinct(sheet.rows[end - 1]).size === 0 || isNote(sheet.rows[end - 1], header, isRegion))) end -= 1;

    // One cell may hold the whole letterhead, a line for each part of it.
    const lines = sheet.rows.slice(titlesFrom, header.titleEnd).flat().flatMap((cell): CellValue[] => (typeof cell === 'string' ? cell.split(/[\r\n]+/) : [cell]));
    const titles = [...new Set(lines.map(text).filter(Boolean))];
    const notes = sheet.rows.slice(header.firstDataRow, end).filter((row) => isNote(row, header, isRegion)).flatMap((row) => [...distinct(row)]);
    tables.push({ header, end, context: readContext(sheet, header, titles, notes, tables[tables.length - 1]?.context) });
    titlesFrom = end;
    found = next;
  }
  return tables;
}

function nextHeader(sheet: UploadSheet, from: number, limit: number): { header: Header } | null {
  for (let index = from; index < Math.min(sheet.rows.length, limit); index += 1) {
    const header = readHeader(sheet, index);
    if (header) return { header };
  }
  return null;
}

/** What a table's own titles leave out is taken from the table above it on the same sheet, then from the sheet's name. */
function readContext(sheet: UploadSheet, header: Header, lines: string[], notes: string[], previous: TableContext | undefined): TableContext {
  const cumulative = [...lines, sheet.name].find((title) => cumulativeIn(title) === 'yes');
  if (cumulative) {
    throw new UploadParseError(
      `Judul "${cumulative.slice(0, 80)}" menyebut angka kumulatif. Petakeu menyimpan angka setiap bulan, jadi gunakan berkas berisi realisasi per bulan.`,
    );
  }
  const titles = [...new Set(lines.map(titleContent).filter(Boolean))];
  const year = findYear(titles);
  const monthNumber = findMonth(titles);
  const hints = [header.unknownParent, titles.map(withoutExclusions).join('\n'), ...(previous ? [] : [sheet.name]), ...(previous?.typeHints ?? [])];
  return {
    year: year === undefined ? previous?.year ?? findYear([sheet.name]) : year,
    month: monthNumber === undefined ? previous?.month ?? monthOfSheet(sheet.name) : monthNumber,
    monthFromSheet: monthNumber === undefined && (previous?.monthFromSheet ?? true),
    continues: previous !== undefined && titles.every((title) => previous.titles.includes(title)),
    unit: findUnit([...lines, ...notes]) ?? previous?.unit ?? null,
    subject: subjectOf(titles) ?? previous?.subject ?? subjectOf([sheet.name]),
    titles: titles.length > 0 ? titles : previous?.titles ?? [],
    typeHints: [...new Set(hints)].filter((hint): hint is string => Boolean(hint)).map((hint) => hint.slice(0, 500)),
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

const MONTH_LABELS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

/** Collects figures that end up nowhere, so that each of them is either imported or named. */
class Leftovers {
  private readonly columns = new Map<number, number>();
  private readonly rows: number[] = [];

  constructor(private readonly header: Header, private readonly amounts: ReadonlySet<number>) {}

  /** Looks at the cells of a row that is imported. */
  checkRow(row: readonly CellValue[]): void {
    row.forEach((cell, column) => {
      if (this.amounts.has(column) || this.header.understood.has(column) || !isFigure(cell)) return;
      this.columns.set(column, (this.columns.get(column) ?? 0) + 1);
    });
  }

  skipRow(index: number, row: readonly CellValue[]): void {
    if (row.some((cell) => typeof cell === 'number' && !/^(?:19|20)\d{2}$/.test(String(cell)))) this.rows.push(index + 1);
  }

  notices(importedRows: number): UploadNotice[] {
    const { titles } = this.header;
    // A column of figures beside an amount could be anything, the real amount included. A single one is a jotting.
    const beside = [...this.columns].find(([column, figures]) => !titles[column] && this.amounts.has(column - 1) && (figures > 2 || figures * 2 > importedRows));
    if (beside) {
      throw new UploadParseError(
        `Kolom di sebelah kanan "${titles[beside[0] - 1]}" berisi angka tetapi tidak berjudul, sehingga maknanya tidak pasti. Beri judul pada setiap kolom, misalnya "Target" dan "Realisasi".`,
      );
    }
    const found: UploadNotice[] = [];
    if (this.columns.size > 0) {
      const labels = [...this.columns.keys()].map((column) => titles[column] || `kolom ${columnLetter(column)} tanpa judul`);
      found.push({ code: 'column_ignored', column: 'gross_amount', message: `Kolom ${quoted([...new Set(labels)])} berisi angka tetapi tidak dikenali, sehingga tidak diimpor` });
    }
    if (this.rows.length > 0) {
      found.push({ code: 'row_ignored', column: 'gross_amount', message: `Baris ${this.rows.slice(0, 10).join(', ')}${this.rows.length > 10 ? ', …' : ''} berisi angka tetapi tidak dibaca sebagai data wilayah, sehingga tidak diimpor` });
    }
    return found;
  }
}

/** Decimals that a cell shows: 2 for 5.25 and "5,25". */
function decimalsOf(cell: CellValue | undefined): number {
  const digits = typeof cell === 'number' ? /\.(\d+)$/.exec(String(cell))?.[1] : /[.,](\d{1,2})$/.exec(text(cell))?.[1];
  return Math.min(6, digits?.length ?? 0);
}

/** Compares the file's own totals with what was read: the surest sign that a row or a digit went missing. */
class TotalCheck {
  private readonly sums = new Map<number, { all: bigint; before: bigint[]; rows: number; decimals: number; announced: { total: bigint; from: bigint } | null }>();
  private readonly differences: string[] = [];

  constructor(private readonly header: Header, private readonly factorOf: (column: number) => number) {}

  private sum(column: number) {
    const known = this.sums.get(column) ?? { all: 0n, before: [0n], rows: 0, decimals: 0, announced: null };
    this.sums.set(column, known);
    return known;
  }

  add(column: number, cell: CellValue | undefined, amount: unknown): void {
    if (typeof amount !== 'number') return;
    const sum = this.sum(column);
    sum.all += toSen(amount) ?? 0n;
    sum.rows += 1;
    sum.decimals = Math.max(sum.decimals, decimalsOf(cell));
  }

  /** A total covers the rows since any of the totals before it, or since the start: subtotals may stand within subtotals. */
  compare(column: number, amount: unknown): void {
    if (typeof amount !== 'number') return;
    const sum = this.sum(column);
    this.judge(column, toSen(amount) ?? 0n, sum.before.map((earlier) => sum.all - earlier));
    if (sum.before[sum.before.length - 1] !== sum.all) sum.before.push(sum.all);
  }

  /** The total below the next page may be of that page only. */
  turnPage(): void {
    for (const sum of this.sums.values()) if (!sum.before.includes(sum.all)) sum.before.push(sum.all);
  }

  /** A total that stands above its rows, as on the line of a province. */
  announce(column: number, amount: unknown): void {
    this.settle(column);
    const sum = this.sum(column);
    sum.announced = typeof amount === 'number' ? { total: toSen(amount) ?? 0n, from: sum.all } : null;
  }

  private settle(column: number): void {
    const sum = this.sum(column);
    if (sum.announced) this.judge(column, sum.announced.total, [sum.all - sum.announced.from]);
    sum.announced = null;
  }

  private judge(column: number, total: bigint, candidates: readonly bigint[]): void {
    const sum = this.sum(column);
    // Every amount was rounded to the decimals it is shown with.
    const slack = BigInt(Math.ceil(((sum.rows + 1) * Math.max(1, this.factorOf(column)) * 50) / 10 ** sum.decimals + 100));
    if (this.differences.length >= 5 || candidates.some((read) => (read > total ? read - total : total - read) <= slack)) return;
    const rupiah = (sen: bigint) => `Rp ${(fromSen(sen) ?? 0).toLocaleString('id-ID')}`;
    this.differences.push(`"${this.header.titles[column].slice(0, 40)}": tertulis ${rupiah(total)}, terbaca ${rupiah(candidates[candidates.length - 1])}`);
  }

  notices(): UploadNotice[] {
    for (const column of this.sums.keys()) this.settle(column);
    return this.differences.length === 0 ? [] : [{
      code: 'total_mismatch', column: 'gross_amount',
      message: `Jumlah di berkas berbeda dari jumlah baris yang dibaca (${this.differences.join('; ')}). Periksa apakah ada baris yang terlewat atau salah baca`,
    }];
  }
}

/** Running totals look like good months: every region rises or stays the same, month after month. A title with "s.d." makes it likely. */
function looksCumulative(rows: readonly SheetRow[], announced: boolean): boolean {
  const series = new Map<string, Array<[string, number]>>();
  for (const row of rows) {
    if (typeof row.grossRaw !== 'number' || typeof row.periodRaw !== 'string') continue;
    const key = [row.regionRaw || row.codeBpsRaw, row.revenueTypeRaw, row.periodRaw.slice(0, 4)].join('|');
    series.set(key, [...(series.get(key) ?? []), [row.periodRaw, row.grossRaw]]);
  }
  const long = [...series.values()].filter((months) => months.length >= (announced ? 2 : 3));
  return long.length >= (announced ? 1 : 4) && long.every((months) => {
    const amounts = months.sort(([a], [b]) => a.localeCompare(b)).map(([, amount]) => amount);
    return amounts.every((amount, index) => index === 0 || amount >= amounts[index - 1]) && amounts[amounts.length - 1] > amounts[0];
  });
}

/** Sheets are often copied and only half renamed. The title counts, but someone has to look. */
function contradictionOf(sheetName: string, { titles, year, month: titleMonth }: TableContext, asksMonth: boolean, asksType: boolean): UploadNotice | null {
  const says = (code: UploadNotice['code'], column: string, used: string): UploadNotice => ({
    code, column, message: `Judul menyebut ${used}, tetapi lembarnya bernama "${sheetName.slice(0, 60)}". Angka disimpan sebagai ${used}; pastikan itu benar`,
  });
  const sheetYear = findYear([sheetName]);
  if (year && sheetYear && year !== sheetYear && findYear(titles) === year) return says('period_from_title', 'period', `tahun ${year}`);
  const sheetMonth = monthOfSheet(sheetName);
  if (asksMonth && titleMonth && sheetMonth && titleMonth !== sheetMonth) return says('period_from_title', 'period', `bulan ${MONTH_LABELS[titleMonth - 1]}`);
  const [inTitle, inSheet] = [typesMentioned(titles.map(withoutExclusions).join('\n')), typesMentioned(sheetName)];
  if (asksType && inTitle.length === 1 && inSheet.length > 0 && !inSheet.includes(inTitle[0])) return says('type_from_title', 'revenue_type', inTitle[0].toUpperCase().replace('_', '-'));
  return null;
}

/**
 * A year of all 514 kabupaten/kota with five types is 30,840. With months across,
 * a small sheet holds far more, and each figure becomes a row that is checked,
 * reviewed and saved. The memory of `api` and `worker` is made for this many.
 */
const MAX_FIGURES = 35_000;
function assertFigures(count: number): void {
  if (count > MAX_FIGURES) throw new UploadParseError(`Berkas berisi lebih dari ${MAX_FIGURES.toLocaleString('id-ID')} angka. Pisahkan berkasnya, misalnya satu berkas per tahun.`);
}

/** Where the previous page of the same table stopped. */
interface Section {
  province: string;
  type: string;
  /** Whether a region has been read, so that a total covers rows above it. */
  started: boolean;
  totals: TotalCheck | null;
}
const newSection = (): Section => ({ province: '', type: '', started: false, totals: null });

const sameHeadings = (one: Header, other: Header) => one.titles.join('|') === other.titles.join('|');

function parseTable(sheet: UploadSheet, table: Table, isRegion: RegionTest, section: Section): SheetRow[] {
  const { header, end, context } = table;
  const { columns } = header;
  assertDated(header, context);
  const notices: UploadNotice[] = [];
  const amountSet = new Set(amountColumns(header));

  // ── What the titles add ─────────────────────────────────────────────────────
  const titleMonth = columns.period === undefined && !header.groups.some((group) => group.monthNumber !== null);
  if (titleMonth) {
    const years = [header.year, context.year, ...header.groups.map((group) => group.year)];
    if (!context.month || (columns.year === undefined && !years.some(Boolean))) {
      throw new MissingMonthError(`Bulan untuk data di lembar "${sheet.name}" tidak ditemukan. Tambahkan kolom Periode, atau tulis bulan dan tahunnya di atas tabel, misalnya "Bulan Januari 2026".`);
    }
    const year = columns.year === undefined && header.groups.every((group) => !group.year) ? header.year ?? context.year : null;
    // A title that names the month is as good as a column; sheets are often copied without being renamed.
    if (context.monthFromSheet) notices.push({ code: 'period_from_title', column: 'period', message: `Periode ${year ? month(year, context.month) : `bulan ${MONTH_LABELS[context.month - 1]}`} diambil dari nama lembar` });
  }
  const contradiction = contradictionOf(sheet.name, context, titleMonth, columns.type === undefined && !header.groups.some((group) => group.revenueType));
  if (contradiction) notices.push(contradiction);
  // Above a column for every month, "s.d. Maret" says which months there are.
  const upTo = titleMonth ? context.titles.find((title) => cumulativeIn(title) === 'maybe') : undefined;
  if (upTo) {
    notices.push({ code: 'maybe_cumulative', column: 'gross_amount', message: `Judul menyebut "${upTo.slice(0, 80)}". Pastikan angkanya per bulan, bukan kumulatif sejak awal tahun` });
  }
  if (header.unknownParent && columns.type === undefined) {
    notices.push({ code: 'heading_unclear', column: 'revenue_type', message: `Judul "${header.unknownParent.slice(0, 80)}" di atas kolom nominal tidak dikenali sebagai jenis penerimaan` });
  }

  if (header.yearlyTarget !== null) {
    notices.push({ code: 'target_ignored', column: 'target_amount', message: `Kolom "${header.titles[header.yearlyTarget].slice(0, 60)}" tidak diimpor karena tampak sebagai target setahun. Petakeu menyimpan target per bulan` });
  }

  // "TARGET PENDAPATAN 2026" above columns that only say "Jan", "Feb" or "Nominal".
  const undecided = header.groups.some((group) => group.assumed) || header.genericAmount;
  const hasTarget = header.amounts.target !== undefined || header.groups.some((group) => group.columns.target !== undefined);
  const asTarget = undecided && context.subject === 'target' && !hasTarget;
  if (undecided && context.subject === 'both' && !hasTarget) {
    throw new UploadParseError('Judul menyebut target dan realisasi, tetapi kolom nominalnya tidak menyebut yang mana. Beri judul "Target" atau "Realisasi" pada kolomnya.');
  }
  if (asTarget) {
    const reason = [...context.titles, sheet.name].find((title) => subjectOf([title]) === 'target') ?? 'target';
    notices.push({ code: 'read_as_target', column: 'target_amount', message: `Angka dibaca sebagai target, bukan realisasi, karena judul menyebut "${reason.slice(0, 80)}"` });
  }

  // ── Units ───────────────────────────────────────────────────────────────────
  const someScaled = [...amountSet].some((column) => (header.units.get(column)?.factor ?? 1) > 1);
  const unitOf = (column: number): Unit | null => {
    const own = header.units.get(column);
    // "Dalam rupiah" above the table does not contradict one column in millions.
    if (own && context.unit && context.unit.factor > 1 && own.factor > 1 && own.factor !== context.unit.factor) {
      throw new UploadParseError(`Satuan nominal tidak konsisten: "${context.unit.label}" dan "${own.label}".`);
    }
    // "(Rp)" next to "(Rp juta)" means plain rupiah; on its own it only names the currency.
    return own ?? (someScaled && header.plainRupiah.has(column) ? null : context.unit);
  };
  const scaled = new Map<string, number[]>();
  for (const column of amountSet) {
    const unit = unitOf(column);
    if (unit && unit.factor > 1) scaled.set(unit.label, [...(scaled.get(unit.label) ?? []), column]);
  }
  for (const [label, scaledColumns] of scaled) {
    const which = scaledColumns.length === amountSet.size ? 'Nominal' : `Kolom ${quoted(scaledColumns.map((column) => header.titles[column]))}`;
    notices.push({ code: 'amount_scaled', column: 'gross_amount', message: `${which} dikalikan ${unitOf(scaledColumns[0])!.factor.toLocaleString('id-ID')} karena berkas menyebut "${label}"` });
  }

  // One value over several amount cells cannot say how it is divided among them.
  const cellsPerArea = new Map<string, number>();
  for (const [position, area] of sheet.merged ?? []) {
    const [row, column] = position.split(':').map(Number);
    if (row >= header.firstDataRow && row < end && amountSet.has(column)) cellsPerArea.set(area, (cellsPerArea.get(area) ?? 0) + 1);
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
  const leftovers = new Leftovers(header, amountSet);
  const headingWidth = Math.max(...sheet.rows.slice(header.titleEnd, header.firstDataRow).map((row) => row.length));
  if (!context.continues) Object.assign(section, newSection());
  const totals = section.totals ?? new TotalCheck(header, (column) => unitOf(column)?.factor ?? 1);
  if (section.totals) totals.turnPage();
  section.totals = totals;
  /** The names in the next line with content, to see whether a province heads the regions below it. */
  const nextNames = (from: number) => {
    const next = sheet.rows.slice(from + 1, end).find((row) => distinct(row).size > 0) ?? [];
    return [...distinct(next)];
  };
  for (let index = header.firstDataRow; index < end; index += 1) {
    assertFigures(rows.length);
    const row = sheet.rows[index];
    const at = (column: keyof Header['columns']): string => (columns[column] === undefined ? '' : text(row[columns[column]!]));
    const filled = row.map(text).filter(Boolean);
    if (filled.length === 0 || isNumbering(filled)) continue;
    const labels = [at('region'), at('codeBps'), at('province'), at('type'), filled[0], filled[1] ?? ''];
    if (labels.some((label) => AVERAGE_ROW.test(label))) continue;
    const total = labels.find(isTotal);
    if (total) {
      const own = unspaced(total);
      const aboutType = typesMentioned(own);
      // With a column for the type, "Jumlah PKB" at the end adds up rows from all over the table.
      const comparable = !cumulativeIn(own) && (isPlainTotal(withoutTypes(own)) || isRegion(own.replace(TOTAL_ROW, '')) || /\b(?:prov|kab|kota)/i.test(own))
        && (aboutType.length === 0 || (columns.type === undefined && aboutType[0] === section.type));
      for (const column of comparable ? amountSet : []) {
        const amount = amountAt(row, index, column);
        if (!section.started) totals.announce(column, amount);
        else totals.compare(column, amount);
      }
      continue;
    }

    // A province or a revenue type may head the rows below it, with or without a total of its own.
    const words = [...new Set(row.filter((cell, column) => !amountSet.has(column) || !isFigure(cell)).map(text).filter(Boolean))].filter((word) => !isFigure(word));
    const [first = '', ...others] = words;
    // "A. PKB" in one cell, or "A" and "PKB" in two.
    const lettered = others.length > 0 && /^(?:[a-z]|[ivx]{1,4})\.?$/i.test(first);
    const line = (lettered ? others : words).join(' ');
    const title = line.replace(ENUMERATOR, '');
    const hasFigures = [...amountSet].some((column) => isFigure(row[column]));
    const heads = (lettered ? others : words).length === 1;
    const province = heads ? PROVINCE_ROW.exec(title) : null;
    if (province && (!hasFigures || (nextNames(index).length > 0 && !nextNames(index).some((name) => PROVINCE_ROW.test(name.replace(ENUMERATOR, '')))))) {
      section.province = province[2].trim();
      if (hasFigures) for (const column of amountSet) totals.announce(column, amountAt(row, index, column));
      continue;
    }
    const known = heads && !isRegion(title) && at('type') === '';
    const type = known ? typeOfHeading(title) : null;
    if (type) {
      if (hasFigures && section.started && !section.type) {
        throw new UploadParseError(`Baris ${index + 1} di lembar "${sheet.name}" berisi angka untuk ${title}, tetapi tidak menyebut wilayahnya. Tulis nama wilayah dan jenis penerimaan pada setiap baris, masing-masing di kolomnya sendiri.`);
      }
      section.type = type;
      if (hasFigures) for (const column of amountSet) totals.announce(column, amountAt(row, index, column));
      continue;
    }
    if (isNote(row, header, isRegion)) {
      // Below a type, another short line starts another part, unless it only groups regions.
      const another = known && !hasFigures && title.length <= 60 && !REGION_GROUP.test(title) && nextNames(index).some((name) => isRegion(name) || /^\d+$/.test(name));
      if (another && (section.type || otherLevies(title).length > 0)) section.type = title;
      else leftovers.skipRow(index, row);
      continue;
    }
    section.started = true;
    const broken = Boolean(sheet.delimiter) && isBrokenLine(row, headingWidth, sheet.delimiter!, Math.min(...amountSet));
    if (!broken) leftovers.checkRow(row);

    const rowYear = columns.year === undefined ? undefined : /^\d{4}$/.test(at('year')) ? Number(at('year')) : null;
    const yearFor = (group?: ValueGroup) => (rowYear === undefined ? group?.year ?? header.year ?? context.year : rowYear);
    const periodOf = (group?: ValueGroup): unknown => {
      const year = yearFor(group);
      if (group?.period && rowYear === undefined) return group.period;
      if (group?.monthNumber) return year ? month(year, group.monthNumber) : null;
      if (columns.period !== undefined) return rowPeriod(row[columns.period] ?? null, year);
      return year && context.month ? month(year, context.month) : null;
    };
    const base = {
      excelRow: index + 1,
      column: null,
      provinceRaw: at('province') || section.province,
      regionRaw: at('region'),
      regionInFile: at('region'),
      codeBpsRaw: at('codeBps'),
      regionIdRaw: at('regionId'),
      revenueTypeRaw: at('type') || section.type,
      sourceRaw: at('source') || DEFAULT_SOURCE,
      rawValues: Object.fromEntries(row.map((value, column): [string, unknown] => [header.names[column] || `kolom_${column + 1}`, value instanceof Date ? text(value) : value ?? ''])),
      typeHints: context.typeHints,
      ...(broken
        ? { problem: 'Baris ini memiliki lebih banyak isian daripada judul kolomnya, atau nominalnya terpotong oleh koma. Nominal yang memakai koma harus diapit tanda kutip.' }
        : {}),
    } satisfies Partial<SheetRow>;
    const read = (group: ValueGroup['columns']): Record<`${Amount}Raw`, unknown> => {
      const amountOf = (column: number | undefined) => {
        const amount = amountAt(row, index, column);
        if (column !== undefined) totals.add(column, row[column], amount);
        return amount;
      };
      const amounts = { grossRaw: amountOf(group.gross), shareRaw: amountOf(group.share), netRaw: amountOf(group.net), targetRaw: amountOf(group.target) };
      return asTarget ? { ...amounts, grossRaw: null, targetRaw: amounts.grossRaw } : amounts;
    };

    if (header.groups.length === 0) {
      rows.push({ ...base, periodRaw: periodOf(), ...read(header.amounts) });
      continue;
    }
    for (const group of header.groups) {
      const amounts = read(group.columns);
      // One row per region and month: an empty month simply has no report yet.
      if (Object.values(amounts).every((value) => value === null)) continue;
      rows.push({ ...base, ...amounts, column: group.label, periodRaw: periodOf(group), ...(group.revenueType ? { revenueTypeRaw: group.revenueType } : {}) });
    }
  }
  const targetsOnly = asTarget || amountColumns(header).every((column) => ![header.amounts, ...header.groups.map((group) => group.columns)].some((group) => group.gross === column));
  if (!targetsOnly && !titleMonth && looksCumulative(rows, context.titles.some((title) => cumulativeIn(title) === 'maybe'))) {
    notices.push({ code: 'maybe_cumulative', column: 'gross_amount', message: 'Angka setiap wilayah tidak pernah turun dari bulan ke bulan. Pastikan angkanya per bulan, bukan kumulatif sejak awal tahun' });
  }
  const all = [...notices, ...leftovers.notices(rows.length)];
  return rows.map((row) => ({ ...row, ...(all.length > 0 ? { notices: all } : {}), ...(targetsOnly ? { targetsOnly } : {}) }));
}

/** Column numbers under the headings: "1 2 3 4", "(1) (2) (3)", "1 2 3 4=3/2". */
function isNumbering(filled: readonly string[]): boolean {
  return filled.length > 2 && filled.every((value, position) => value.replace(/[()\s]/g, '').split('=')[0] === String(position + 1));
}

/** A line of a text file that a comma inside an amount has cut into too many pieces. */
function isBrokenLine(row: readonly CellValue[], width: number, delimiter: string, firstAmount: number): boolean {
  if (row.slice(width).some((cell) => text(cell) !== '')) return true;
  if (delimiter !== ',') return false;
  return row.slice(firstAmount).some((cell, index, cells) => {
    const [value, next] = [text(cell), text(cells[index + 1] ?? null)];
    // "1,500,000" leaves "000" behind, which nobody types as an amount; "1,500,250" only shows in the length of the line.
    return /^-?\d{1,3}$/.test(value) && (/^0\d{2}$/.test(next) || (row.length > width && /^\d{3}$/.test(next)));
  });
}

/** The period cell, completed with the year when it holds a month only. */
function rowPeriod(value: CellValue, year: number | null | undefined): unknown {
  if (normalizePeriod(value) || !year) return value;
  const monthNumber = monthOnly(value);
  return monthNumber ? month(year, monthNumber) : value;
}

interface ReadSheet {
  sheet: UploadSheet;
  tables: Table[];
  notices: UploadNotice[];
  rows: SheetRow[];
  /** Why a sheet with a table gave no rows. */
  skipped?: MissingMonthError;
}

/** Finds the tables in the workbook, whatever surrounds them, and returns their data rows. */
export function parseUploadSheets(sheets: readonly UploadSheet[], isRegion: RegionTest = () => false): ParsedUploadRow[] {
  const visible = sheets.filter((sheet) => !sheet.hidden);
  const own = visible.find((sheet) => CANONICAL_SHEETS.includes(sheet.name));
  // The app's own export repeats its data on presentation sheets; any other sheet may hold more.
  const presentation = own ? [...PRESENTATION_SHEETS, ...listedOnCover(visible)] : [];
  const wanted = own ? [own, ...visible.filter((sheet) => sheet !== own && !presentation.includes(sheet.name))] : visible;
  const read = wanted.map((original): ReadSheet => {
    const { sheet, notices } = visiblePart(original);
    return { sheet, tables: findTables(sheet, isRegion), notices, rows: [] };
  });
  if (read.every(({ tables }) => tables.length === 0)) {
    throw new UploadParseError(
      'Judul kolom tidak dikenali. Berkas harus memiliki kolom wilayah (nama atau kode BPS), periode, dan nominal, atau satu kolom untuk setiap bulan.',
    );
  }
  for (const entry of read) {
    assertFigures(read.reduce((sum, { rows }) => sum + rows.length, 0));
    try {
      const section = newSection();
      const mismatches: UploadNotice[] = [];
      entry.rows = entry.tables.flatMap((table, position) => {
        const rows = parseTable(entry.sheet, table, isRegion, section);
        const next = entry.tables[position + 1];
        // The total of a long table stands on its last page.
        if (next?.context.continues && sameHeadings(next.header, table.header)) return rows;
        mismatches.push(...section.totals!.notices());
        section.totals = null;
        return rows;
      });
      if (mismatches.length > 0) entry.rows = entry.rows.map((row) => ({ ...row, notices: [...(row.notices ?? []), ...mismatches] }));
    } catch (error) {
      if (!(error instanceof MissingMonthError)) throw error;
      entry.skipped = error;
    }
  }
  assertFigures(read.reduce((sum, { rows }) => sum + rows.length, 0));
  const parsed = read.filter(({ rows }) => rows.length > 0);
  const undated = read.filter(({ skipped }) => skipped);
  if (parsed.length === 0) throw undated[0]?.skipped ?? new UploadParseError('Berkas tidak berisi baris data.');

  const names = (entries: readonly { sheet: UploadSheet }[]) => quoted(entries.map(({ sheet }) => sheet.name));
  const unread = read.filter(({ sheet, tables }) => tables.length === 0 && looksLikeData(sheet));
  const hidden = sheets.filter((sheet) => sheet.hidden && looksLikeData(sheet)).map((sheet) => ({ sheet }));
  const ignored = (entries: readonly { sheet: UploadSheet }[], why: string): UploadNotice[] =>
    entries.length === 0 ? [] : [{ code: 'sheet_ignored', column: 'region', message: `Lembar ${names(entries)} berisi angka tetapi ${why}, sehingga tidak diimpor` }];
  const fileNotices: UploadNotice[] = [
    ...read.flatMap(({ notices }) => notices),
    ...ignored(unread, 'judul kolomnya tidak dikenali'),
    ...ignored(undated, 'bulannya tidak disebut'),
    ...ignored(hidden, 'disembunyikan'),
  ];

  // The row number in Excel says enough while there is one sheet with one amount per row.
  const plain = parsed.length === 1 && parsed[0].tables.every((table) => table.header.groups.length === 0);
  let position = 0;
  return parsed.flatMap(({ sheet, rows }) =>
    rows.map(({ excelRow, column, ...row }): ParsedUploadRow => {
      position += 1;
      const notices = [...(row.notices ?? []), ...fileNotices];
      const complete = { ...row, ...(notices.length > 0 ? { notices } : {}), ...(parsed.length > 1 ? { sheet: sheet.name } : {}) };
      if (plain) return { ...complete, rowNumber: excelRow, location: null };
      const place = [parsed.length > 1 ? `lembar ${sheet.name}` : '', `baris ${excelRow}`, column ? `kolom ${column}` : ''].filter(Boolean).join(', ');
      return { ...complete, rowNumber: position, location: place.charAt(0).toUpperCase() + place.slice(1) };
    }));
}

/** Rows that pair words with figures: probably a table whose headings we do not know. */
function looksLikeData(sheet: UploadSheet): boolean {
  const rows = sheet.rows.filter((row) => row.some((cell) => typeof cell === 'number') && row.some((cell) => typeof cell === 'string' && /[a-z]{3}/i.test(canonical(cell))));
  return rows.length >= 1;
}
