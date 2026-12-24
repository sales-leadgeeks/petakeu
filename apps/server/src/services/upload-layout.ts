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
  codeBpsRaw: string;
  regionIdRaw: string;
  revenueTypeRaw: string;
  sourceRaw: string;
  periodRaw: unknown;
  grossRaw: unknown;
  shareRaw: unknown;
  netRaw: unknown;
  targetRaw: unknown;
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

interface MonthColumn {
  index: number;
  label: string;
  monthNumber: number;
  /** Known when the header names the year too. */
  period: string | null;
}

function monthColumns(header: CellValue[]): MonthColumn[] {
  const columns: MonthColumn[] = [];
  header.forEach((cell, index) => {
    const label = text(cell);
    if (!label) return;
    const period = normalizePeriod(cell);
    if (period) columns.push({ index, label, monthNumber: Number(period.slice(5)), period });
    else if (MONTHS[label.toLowerCase().replace(/\.$/, '')]) {
      columns.push({ index, label, monthNumber: MONTHS[label.toLowerCase().replace(/\.$/, '')], period: null });
    }
  });
  return columns;
}

interface Header {
  rowIndex: number;
  names: string[];
  columns: Partial<Record<Column, number>>;
  months: MonthColumn[];
}

function readHeader(row: CellValue[], rowIndex: number): Header | null {
  const names = row.map((cell) => (cell instanceof Date ? '' : canonical(text(cell))));
  const columns: Partial<Record<Column, number>> = {};
  for (const column of Object.keys(HEADER_ALIASES) as Column[]) {
    const index = names.findIndex((name) => HEADER_ALIASES[column].includes(name));
    if (index >= 0) columns[column] = index;
  }
  // Older templates used "jenis_penerimaan" for what is now "sumber".
  if (columns.source === undefined && columns.type !== undefined && names[columns.type] === 'jenis_penerimaan') {
    columns.source = columns.type;
  }
  const hasRegion = columns.region !== undefined || columns.codeBps !== undefined || columns.regionId !== undefined;
  const months = monthColumns(row);
  if (hasRegion && columns.period !== undefined && columns.gross !== undefined) return { rowIndex, names, columns, months: [] };
  if (hasRegion && months.length > 0) return { rowIndex, names, columns, months };
  return null;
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

/** The year in "Tahun 2026", "TA 2026" or a bare "2026" above the table or in the sheet name. */
function findYear(sheet: UploadSheet, headerIndex: number): number | null {
  const years = new Set<number>();
  for (const value of [sheet.name, ...sheet.rows.slice(0, headerIndex).flat().map(text)]) {
    for (const match of value.matchAll(/(?<!\d)(20\d{2})(?!\d)/g)) years.add(Number(match[1]));
  }
  return years.size === 1 ? [...years][0] : null;
}

function parseSheet(sheet: UploadSheet, header: Header): ParsedUploadRow[] {
  const { columns } = header;
  const at = (row: CellValue[], column: Column): CellValue => (columns[column] === undefined ? null : row[columns[column]!] ?? null);
  const months = header.months.map((entry) => {
    if (entry.period) return { ...entry, period: entry.period };
    const year = findYear(sheet, header.rowIndex);
    if (!year) {
      throw new UploadParseError(
        `Tahun untuk kolom bulan "${entry.label}" tidak diketahui. Tulis tahunnya pada judul kolom (misalnya "Jan 2026") atau di atas tabel ("Tahun 2026").`,
      );
    }
    return { ...entry, period: month(year, entry.monthNumber)! };
  });

  const rows: ParsedUploadRow[] = [];
  let sectionProvince = '';
  for (let index = header.rowIndex + 1; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index];
    const filled = row.map(text).filter(Boolean);
    if (filled.length === 0) continue;
    // Column numbers ("1 2 3 4") and a header repeated on every printed page.
    if (readHeader(row, index)) continue;
    if (filled.length > 2 && filled.every((value, position) => value.replace(/[()]/g, '') === String(position + 1))) continue;

    const names = [text(at(row, 'region')), text(at(row, 'codeBps')), text(at(row, 'province')), filled[0]];
    if (names.some((name) => TOTAL_ROW.test(name))) continue;
    // A line that only names a province heads the kabupaten/kota below it.
    const section = PROVINCE_ROW.exec(filled[0]);
    if (section && new Set(filled).size === 1) {
      sectionProvince = section[2].trim();
      continue;
    }

    const base = {
      provinceRaw: text(at(row, 'province')) || sectionProvince,
      regionRaw: text(at(row, 'region')),
      codeBpsRaw: text(at(row, 'codeBps')),
      regionIdRaw: text(at(row, 'regionId')),
      revenueTypeRaw: text(at(row, 'type')),
      sourceRaw: columns.source === undefined ? DEFAULT_SOURCE : text(at(row, 'source')),
      rawValues: Object.fromEntries(row.map((value, column): [string, unknown] => [header.names[column] || `kolom_${column + 1}`, value instanceof Date ? text(value) : value ?? ''])),
    };
    if (!base.regionRaw && !base.codeBpsRaw && !base.regionIdRaw && filled.length < 2) continue; // Footnotes.

    if (months.length === 0) {
      rows.push({
        ...base,
        rowNumber: index + 1,
        location: null,
        periodRaw: at(row, 'period'),
        grossRaw: at(row, 'gross'),
        shareRaw: at(row, 'share'),
        netRaw: at(row, 'net'),
        targetRaw: at(row, 'target'),
      });
      continue;
    }
    for (const entry of months) {
      const value = row[entry.index] ?? null;
      // One row per region and month: an empty month simply has no report yet.
      if (isBlankAmount(value)) continue;
      rows.push({
        ...base,
        rowNumber: rows.length + 1,
        location: `Baris ${index + 1}, kolom ${entry.label}`,
        periodRaw: entry.period,
        grossRaw: value,
        shareRaw: null,
        netRaw: null,
        targetRaw: null,
      });
    }
  }
  return rows;
}

/** Empty, or one of the dashes people type for "nothing here". */
export function isBlankAmount(value: unknown): boolean {
  return typeof value !== 'number' && /^[-–—\s]*$/.test(text(value));
}

/** Finds the table in the workbook, whatever surrounds it, and returns its data rows. */
export function parseUploadSheets(sheets: readonly UploadSheet[]): ParsedUploadRow[] {
  const ordered = [...sheets].sort((left, right) => Number(CANONICAL_SHEETS.includes(right.name)) - Number(CANONICAL_SHEETS.includes(left.name)));
  for (const sheet of ordered) {
    const header = findHeader(sheet);
    if (!header) continue;
    const rows = parseSheet(sheet, header);
    if (rows.length > 0) return rows;
  }
  if (ordered.some((sheet) => findHeader(sheet))) throw new UploadParseError('Berkas tidak berisi baris data.');
  throw new UploadParseError(
    'Judul kolom tidak dikenali. Berkas harus memiliki kolom wilayah (nama atau kode BPS), periode, dan nominal, atau satu kolom untuk setiap bulan.',
  );
}
