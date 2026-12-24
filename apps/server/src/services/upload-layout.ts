import { MERGED_AMOUNT, isBlankAmount, scaleAmount } from './upload-amount';
import { UploadParseError, type CellValue, type UploadSheet } from './upload-file';

export const PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Title rows, logos and blank lines may precede the header. */
const HEADER_SEARCH_ROWS = 30;
/** The importable sheet of the app's own Excel export; preferred over its presentation sheets. */
export const CANONICAL_SHEET = 'Data Impor';
const CANONICAL_SHEETS = [CANONICAL_SHEET, 'Canonical Data'];
/** For files that have no source column at all, so that uploading them again replaces instead of adds. */
export const DEFAULT_SOURCE = 'Setoran';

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
  grossRaw: unknown;
  shareRaw: unknown;
  netRaw: unknown;
  targetRaw: unknown;
  /** What the sheet's name and titles say, for a table that does not state the revenue type itself. */
  sheetName?: string;
  titleText?: string;
  /** Set when the file counts in thousands, millions, …; the amounts above are already whole rupiah. */
  unit?: { label: string; factor: number };
  /** Why this line cannot be read reliably. */
  problem?: string;
}

function canonical(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

type Column = 'regionId' | 'codeBps' | 'province' | 'region' | 'period' | 'gross' | 'share' | 'net' | 'target' | 'type' | 'source';

const HEADER_ALIASES: Record<Column, string[]> = {
  regionId: ['region_id'],
  codeBps: ['kode_bps', 'code_bps', 'bps_code', 'kode_daerah', 'kode_wilayah', 'kode', 'kode_kab_kota', 'region_code'],
  province: ['provinsi', 'province', 'nama_provinsi', 'prov', 'province_name'],
  region: [
    'nama_wilayah', 'nama_daerah', 'nama_kabupaten', 'nama_kota', 'nama_kabupaten_kota', 'nama_kab_kota', 'kabupaten', 'kota',
    'kabupaten_kota', 'kab_kota', 'daerah', 'pemda', 'regency_city', 'regency', 'city', 'region', 'region_name', 'wilayah',
  ],
  period: ['periode', 'period', 'bulan', 'month', 'period_id', 'masa'],
  gross: [
    'nominal', 'amount', 'gross', 'gross_amount', 'gross_setoran', 'setoran_bruto', 'setoran_gross', 'jumlah_setoran', 'setoran',
    'realisasi', 'bruto', 'revenue', 'nilai',
  ],
  share: [
    'share', 'share_amount', 'provincial_share', 'province_share', 'provincial_share_15', 'provincial_share_15_percent', 'share_15',
    'bagi_hasil', 'bagi_hasil_15', 'porsi_provinsi', 'bagian_provinsi', 'cut_amount', 'potongan', 'potongan_15',
  ],
  net: ['net', 'net_amount', 'net_revenue', 'revenue_net', 'net_revenue_idr', 'penerimaan_bersih', 'netto', 'neto', 'setoran_bersih'],
  target: ['target', 'target_amount', 'target_pendapatan', 'target_allocation', 'revenue_target'],
  type: ['jenis', 'jenis_pajak', 'jenis_pendapatan', 'jenis_penerimaan', 'jenis_setoran', 'revenue_type', 'tipe_penerimaan'],
  source: ['sumber', 'source', 'payment_source'],
};

const MONTHS: Record<string, number> = {
  januari: 1, jan: 1, january: 1, februari: 2, pebruari: 2, feb: 2, peb: 2, february: 2, maret: 3, mar: 3, march: 3,
  april: 4, apr: 4, mei: 5, may: 5, juni: 6, jun: 6, june: 6, juli: 7, jul: 7, july: 7, agustus: 8, agu: 8, ags: 8, agt: 8,
  agst: 8, aug: 8, august: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, oct: 10, october: 10, november: 11,
  nopember: 11, nov: 11, nop: 11, desember: 12, des: 12, dec: 12, december: 12,
};

function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  return String(value).replace(/\s+/g, ' ').trim();
}

function month(year: number, monthNumber: number): string | null {
  return monthNumber >= 1 && monthNumber <= 12 && year >= 1990 && year <= 2100
    ? `${year}-${String(monthNumber).padStart(2, '0')}`
    : null;
}

function fullYear(value: string): number {
  return value.length === 2 ? 2000 + Number(value) : Number(value);
}

/** A month in any of the usual spellings, as YYYY-MM; null when it is not one. */
export function normalizePeriod(value: unknown): string | null {
  // ExcelJS gives calendar dates as UTC midnight.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : month(value.getUTCFullYear(), value.getUTCMonth() + 1);
  // Excel turns a typed 2026.10 into the number 2026.1, which would then read as January.
  if (typeof value === 'number' && !Number.isInteger(value)) return null;
  const raw = text(value).toLowerCase();
  if (!raw) return null;
  let match = /^(\d{4})[-/. ]?(\d{1,2})$/.exec(raw) ?? /^(\d{4})[-/.](\d{1,2})[-/.]\d{1,2}(?:[t ].*)?$/.exec(raw);
  if (match) return month(Number(match[1]), Number(match[2]));
  match = /^(\d{1,2})[-/. ](\d{4})$/.exec(raw);
  if (match) return month(Number(match[2]), Number(match[1]));
  match = /^\d{1,2}[-/.](\d{1,2})[-/.](\d{4})$/.exec(raw);
  if (match) return month(Number(match[2]), Number(match[1]));
  match = /^([a-z]+)[-/.,' ]*(\d{4}|\d{2})$/.exec(raw);
  if (match && MONTHS[match[1]]) return month(fullYear(match[2]), MONTHS[match[1]]);
  return null;
}

/** A column that holds the amounts of one month, or of one revenue type. */
interface ValueColumn {
  index: number;
  label: string;
  /** Null while the header leaves out the year. */
  period: string | null;
  monthNumber: number | null;
  revenueType: string | null;
}

function monthColumns(row: CellValue[]): ValueColumn[] {
  return row.flatMap((cell, index): ValueColumn[] => {
    const label = text(cell);
    if (!label) return [];
    const period = normalizePeriod(cell);
    const monthNumber = period ? Number(period.slice(5)) : MONTHS[label.toLowerCase().replace(/\.$/, '')];
    return monthNumber ? [{ index, label, period, monthNumber, revenueType: null }] : [];
  });
}

const TYPE_HEADERS = new Set(['pbb', 'pbb_p2', 'bphtb', 'pkb', 'bbnkb']);

function typeColumns(names: string[], row: CellValue[]): ValueColumn[] {
  return names.flatMap((name, index): ValueColumn[] =>
    TYPE_HEADERS.has(name) ? [{ index, label: text(row[index]), period: null, monthNumber: null, revenueType: text(row[index]) }] : []);
}

const UNITS: Record<string, number> = { ribu: 1e3, juta: 1e6, miliar: 1e9, milyar: 1e9, triliun: 1e12 };
const UNIT_WORD = '(ribu|juta|miliar|milyar|triliun)(?:an)?';
const UNIT_PATTERNS = [
  new RegExp(`\\b(?:dalam|dlm|satuan|rp|rupiah|idr)\\b[\\s.:(]*(?:rp|rupiah)?[\\s.]*${UNIT_WORD}\\b`, 'i'),
  new RegExp(`\\b${UNIT_WORD}\\s*(?:rupiah|rp|idr)\\b`, 'i'),
  new RegExp(`\\(\\s*${UNIT_WORD}\\s*\\)`, 'i'),
];

/** "Nominal (Rp juta)" is the column "Nominal"; its unit is read separately. */
function withoutUnit(label: string): string {
  return label.replace(/\([^)]*\b(?:rp|rupiah|idr|ribu(?:an)?|juta(?:an)?|mil[iy]ar(?:an)?|triliun(?:an)?)\b[^)]*\)/gi, ' ').replace(/\s+rp\.?$/i, '');
}

interface Header {
  rowIndex: number;
  names: string[];
  labels: string[];
  columns: Partial<Record<Column, number>>;
  /** Empty for a table with one amount per row. */
  values: ValueColumn[];
}

function readHeader(row: CellValue[], rowIndex: number): Header | null {
  const names = row.map((cell) => (cell instanceof Date ? '' : canonical(withoutUnit(text(cell)))));
  const columns: Partial<Record<Column, number>> = {};
  for (const column of Object.keys(HEADER_ALIASES) as Column[]) {
    const index = names.findIndex((name) => HEADER_ALIASES[column].includes(name));
    if (index >= 0) columns[column] = index;
  }
  // Older templates used "jenis_penerimaan" for what is now "sumber".
  if (columns.source === undefined && columns.type !== undefined && names[columns.type] === 'jenis_penerimaan') {
    columns.source = columns.type;
  }
  if (columns.region === undefined && columns.codeBps === undefined && columns.regionId === undefined) return null;

  const header = { rowIndex, names, columns, labels: row.map(text) };
  const types = columns.period === undefined ? [] : typeColumns(names, row);
  if (types.length > 0) {
    if (columns.gross !== undefined) {
      throw new UploadParseError(
        `Berkas memiliki kolom ${types.map((type) => type.label).join(', ')} di samping kolom "${text(row[columns.gross])}", sehingga nominal yang harus disimpan tidak jelas. Hapus kolom jumlahnya, atau pakai satu kolom Nominal dan kolom Jenis.`,
      );
    }
    return { ...header, values: types };
  }
  if (columns.period !== undefined && columns.gross !== undefined) return { ...header, values: [] };
  const months = monthColumns(row);
  return months.length > 0 ? { ...header, values: months } : null;
}

function findHeader(sheet: UploadSheet): Header | null {
  for (let index = 0; index < Math.min(sheet.rows.length, HEADER_SEARCH_ROWS); index += 1) {
    const header = readHeader(sheet.rows[index], index);
    if (header) return header;
  }
  return null;
}

const TOTAL_ROW = /^(grand\s*total|sub\s*total|total|jumlah|jml|rata-rata|rerata)\b/i;
const PROVINCE_ROW = /^(prop|prov|propinsi|provinsi)\b\.?\s+(.+)$/i;
/** Regulations and print dates carry years that say nothing about the figures. */
const UNRELATED_YEARS = [
  /\b(?:uu|undang-undang|pp|peraturan|perda|perbup|perwal\w*|pergub|permen\w*|kepmen\w*|keputusan|sk|se)\b.*?\b(?:tahun|thn\.?)\s*20\d{2}/gi,
  /\bno(?:mor|\.)?\s*\d+\S*\s*(?:tahun|thn\.?)\s*20\d{2}/gi,
  /\b(?:dicetak|cetak|tanggal|tgl)\b.*$/gi,
];

function titlesAbove(sheet: UploadSheet, header: Header): string[] {
  return [...new Set(sheet.rows.slice(0, header.rowIndex).flat().map(text).filter(Boolean))];
}

/** The year in "Tahun 2026", "TA 2026" or a bare "2026" above the table or in the sheet name. */
function findYear(texts: readonly string[]): number | null {
  const years = new Set<number>();
  for (const value of texts) {
    const relevant = UNRELATED_YEARS.reduce((rest, pattern) => rest.replace(pattern, ' '), value);
    // "2025/26" covers two years, so it does not say which one a month belongs to.
    if (/20\d{2}\s*[/–-]\s*(?:20)?\d{2}(?!\d)/.test(relevant)) return null;
    for (const match of relevant.matchAll(/(?<!\d)(20\d{2})(?!\d)/g)) years.add(Number(match[1]));
  }
  return years.size === 1 ? [...years][0] : null;
}

/** Gives every month column its year and rejects headers that could be read in two ways. */
function resolveValueColumns(sheet: UploadSheet, header: Header, titles: readonly string[]): ValueColumn[] {
  const undated = header.values.filter((column) => column.period === null && column.monthNumber !== null);
  const year = undated.length > 0 ? findYear([sheet.name, ...titles]) : null;
  const ascending = undated.every((column, index) => index === 0 || column.monthNumber! > undated[index - 1].monthNumber!);
  if (undated.length > 0 && (!year || !ascending)) {
    throw new UploadParseError(
      `Tahun untuk kolom bulan "${undated[0].label}" tidak pasti. Tulis tahunnya pada setiap judul kolom, misalnya "Jan 2026".`,
    );
  }
  const columns = header.values.map((column) => (undated.includes(column) ? { ...column, period: month(year!, column.monthNumber!) } : column));
  const seen = new Set<string>();
  for (const column of columns) {
    const key = column.period ?? canonical(column.revenueType ?? '');
    if (seen.has(key)) {
      throw new UploadParseError(
        `"${column.label}" menjadi judul lebih dari satu kolom, sehingga nominal yang harus disimpan tidak jelas. Sisakan satu kolom realisasi untuk setiap ${column.period ? 'bulan' : 'jenis'}.`,
      );
    }
    seen.add(key);
  }
  return columns;
}

function findUnit(texts: readonly string[]): { label: string; factor: number } | undefined {
  const found = texts.flatMap((value) => {
    const word = UNIT_PATTERNS.map((pattern) => pattern.exec(value)?.[1]).find(Boolean);
    return word ? [{ label: value.slice(0, 80), factor: UNITS[word.toLowerCase()] }] : [];
  });
  if (new Set(found.map((unit) => unit.factor)).size > 1) {
    throw new UploadParseError(`Satuan nominal tidak konsisten: "${found[0].label}" dan "${found.find((unit) => unit.factor !== found[0].factor)!.label}".`);
  }
  return found[0];
}

type SheetRow = Omit<ParsedUploadRow, 'rowNumber' | 'location'> & { excelRow: number; column: string | null };

function parseSheet(sheet: UploadSheet, header: Header): SheetRow[] {
  const { columns } = header;
  const titles = titlesAbove(sheet, header);
  const values = resolveValueColumns(sheet, header, titles);
  const amountColumns = values.length > 0
    ? values.map((column) => column.index)
    : (['gross', 'share', 'net', 'target'] as const).flatMap((column) => columns[column] ?? []);
  const unit = findUnit([...titles, ...header.labels, ...(sheet.rows[header.rowIndex + 1] ?? []).map(text)]);

  // One value over several amount cells cannot say how it is divided among them.
  const cellsPerArea = new Map<string, number>();
  for (const [position, area] of sheet.merged ?? []) {
    const [row, column] = position.split(':').map(Number);
    if (row > header.rowIndex && amountColumns.includes(column)) cellsPerArea.set(area, (cellsPerArea.get(area) ?? 0) + 1);
  }
  const amountAt = (row: CellValue[], rowIndex: number, column: number | undefined): unknown => {
    const value = column === undefined ? null : row[column] ?? null;
    if (isBlankAmount(value)) return null;
    if ((cellsPerArea.get(sheet.merged?.get(`${rowIndex}:${column}`) ?? '') ?? 0) > 1) return MERGED_AMOUNT;
    return unit ? scaleAmount(value, unit.factor) : value;
  };

  const rows: SheetRow[] = [];
  let sectionProvince = '';
  for (let index = header.rowIndex + 1; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index];
    const at = (column: Column): string => (columns[column] === undefined ? '' : text(row[columns[column]!]));
    const filled = row.map(text).filter(Boolean);
    if (filled.length === 0) continue;
    // The header repeated on every printed page, and column numbers ("1 2 3 4").
    if (header.labels.every((label, position) => label === text(row[position]))) continue;
    if (filled.length > 2 && filled.every((value, position) => value.replace(/[()]/g, '') === String(position + 1))) continue;

    if ([at('region'), at('codeBps'), at('province'), filled[0]].some((name) => TOTAL_ROW.test(name))) continue;
    // A line that only names a province heads the kabupaten/kota below it.
    const section = PROVINCE_ROW.exec(filled[0]);
    if (section && new Set(filled).size === 1) {
      sectionProvince = section[2].trim();
      continue;
    }
    if (!at('region') && !at('codeBps') && !at('regionId') && filled.length < 2) continue; // Footnotes.

    const base = {
      excelRow: index + 1,
      column: null,
      provinceRaw: at('province') || sectionProvince,
      regionRaw: at('region'),
      regionInFile: at('region'),
      codeBpsRaw: at('codeBps'),
      regionIdRaw: at('regionId'),
      revenueTypeRaw: at('type'),
      sourceRaw: columns.source === undefined ? DEFAULT_SOURCE : at('source'),
      rawValues: Object.fromEntries(row.map((value, column): [string, unknown] => [header.names[column] || `kolom_${column + 1}`, value instanceof Date ? text(value) : value ?? ''])),
      periodRaw: columns.period === undefined ? null : row[columns.period] ?? null,
      grossRaw: null,
      shareRaw: null,
      netRaw: null,
      targetRaw: null,
      sheetName: sheet.name,
      titleText: titles.join(' ').slice(0, 500),
      ...(unit ? { unit } : {}),
      ...(sheet.delimited && row.slice(header.labels.length).some((cell) => text(cell) !== '')
        ? { problem: 'Baris ini memiliki lebih banyak isian daripada judul kolomnya. Nominal yang memakai koma harus diapit tanda kutip.' }
        : {}),
    } satisfies SheetRow;

    if (values.length === 0) {
      rows.push({
        ...base,
        grossRaw: amountAt(row, index, columns.gross),
        shareRaw: amountAt(row, index, columns.share),
        netRaw: amountAt(row, index, columns.net),
        targetRaw: amountAt(row, index, columns.target),
      });
      continue;
    }
    for (const column of values) {
      const value = amountAt(row, index, column.index);
      // One row per region and month: an empty month simply has no report yet.
      if (value === null) continue;
      rows.push({
        ...base,
        column: column.label,
        grossRaw: value,
        ...(column.period ? { periodRaw: column.period } : {}),
        ...(column.revenueType ? { revenueTypeRaw: column.revenueType } : {}),
      });
    }
  }
  return rows;
}

/** Finds the tables in the workbook, whatever surrounds them, and returns their data rows. */
export function parseUploadSheets(sheets: readonly UploadSheet[]): ParsedUploadRow[] {
  const visible = sheets.filter((sheet) => !sheet.hidden);
  const own = visible.find((sheet) => CANONICAL_SHEETS.includes(sheet.name));
  // The app's own export repeats its data on presentation sheets; any other workbook may spread it over several.
  const tables = (own ? [own] : visible).flatMap((sheet) => {
    const header = findHeader(sheet);
    return header ? [{ sheet, header }] : [];
  });
  if (tables.length === 0) {
    throw new UploadParseError(
      'Judul kolom tidak dikenali. Berkas harus memiliki kolom wilayah (nama atau kode BPS), periode, dan nominal, atau satu kolom untuk setiap bulan.',
    );
  }
  const parsed = tables.map(({ sheet, header }) => ({ sheet, header, rows: parseSheet(sheet, header) })).filter((table) => table.rows.length > 0);
  if (parsed.length === 0) throw new UploadParseError('Berkas tidak berisi baris data.');

  // The row number in Excel says enough while there is one table with one amount per row.
  const plain = parsed.length === 1 && parsed[0].header.values.length === 0;
  let position = 0;
  return parsed.flatMap(({ sheet, rows }) =>
    rows.map(({ excelRow, column, ...row }): ParsedUploadRow => {
      position += 1;
      if (plain) return { ...row, rowNumber: excelRow, location: null };
      const place = [parsed.length > 1 ? `lembar ${sheet.name}` : '', `baris ${excelRow}`, column ? `kolom ${column}` : ''].filter(Boolean).join(', ');
      return { ...row, rowNumber: position, location: place.charAt(0).toUpperCase() + place.slice(1) };
    }));
}
