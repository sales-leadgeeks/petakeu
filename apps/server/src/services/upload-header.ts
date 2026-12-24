import { typeOfHeading } from './revenue-type-names';
import { readAmount } from './upload-amount';
import { UploadParseError, type CellValue, type UploadSheet } from './upload-file';

/** Reads what the lines around a table say: its headings, month, year and unit. */

export type Amount = 'gross' | 'share' | 'net' | 'target';
type Column = 'regionId' | 'codeBps' | 'province' | 'region' | 'period' | 'year' | 'type' | 'source';

export interface Unit {
  label: string;
  factor: number;
}

/** The columns of one month and/or one revenue type. */
export interface ValueGroup {
  label: string;
  /** Null while the heading leaves out the year, or when the group is a type only. */
  period: string | null;
  monthNumber: number | null;
  revenueType: string | null;
  columns: Partial<Record<Amount, number>>;
  /** No heading says whether these are targets or revenue. */
  assumed: boolean;
}

export interface Header {
  rowIndex: number;
  firstDataRow: number;
  labels: string[];
  names: string[];
  columns: Partial<Record<Column, number>>;
  /** For a table with one amount per row. */
  amounts: Partial<Record<Amount, number>>;
  /** "Nominal" or "Jumlah" may be a target when the title says so; "Realisasi" may not. */
  genericAmount: boolean;
  /** For a table with a column for every month or type. */
  groups: ValueGroup[];
  units: ReadonlyMap<number, Unit>;
  /** Titled columns that are not imported and might matter to the person who made the file. */
  unused: number[];
  /** Columns without any title, to the right of the region. */
  untitled: number[];
}

export function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  return String(value).replace(/\s+/g, ' ').trim();
}

export function canonical(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const COLUMN_NAMES: Record<Column, readonly string[]> = {
  regionId: ['region_id'],
  codeBps: ['kode_bps', 'code_bps', 'bps_code', 'kode_daerah', 'kode_wilayah', 'kode', 'kode_kab_kota', 'region_code'],
  province: ['provinsi', 'province', 'nama_provinsi', 'prov', 'province_name'],
  region: [
    'nama_wilayah', 'nama_daerah', 'nama_kabupaten', 'nama_kota', 'nama_kabupaten_kota', 'nama_kab_kota', 'kabupaten', 'kota',
    'kabupaten_kota', 'kab_kota', 'daerah', 'pemda', 'regency_city', 'regency', 'city', 'region', 'region_name', 'wilayah',
  ],
  period: ['periode', 'period', 'bulan', 'month', 'period_id', 'masa'],
  year: ['tahun', 'thn', 'year', 'tahun_anggaran', 'ta'],
  type: ['jenis', 'jenis_pajak', 'jenis_pendapatan', 'jenis_penerimaan', 'jenis_setoran', 'revenue_type', 'tipe_penerimaan'],
  source: ['sumber', 'source', 'payment_source'],
};
const AMOUNT_NAMES: Record<Amount, readonly string[]> = {
  gross: [
    'gross', 'gross_amount', 'gross_setoran', 'setoran_bruto', 'setoran_gross', 'jumlah_setoran', 'setoran', 'realisasi', 'bruto', 'revenue',
    'realisasi_penerimaan', 'realisasi_setoran', 'realisasi_pendapatan', 'realisasi_pajak', 'nominal', 'amount', 'nilai',
  ],
  share: [
    'share', 'share_amount', 'provincial_share', 'province_share', 'provincial_share_15', 'provincial_share_15_percent', 'share_15',
    'bagi_hasil', 'bagi_hasil_15', 'porsi_provinsi', 'bagian_provinsi', 'cut_amount', 'potongan', 'potongan_15',
  ],
  net: ['net', 'net_amount', 'net_revenue', 'revenue_net', 'net_revenue_idr', 'penerimaan_bersih', 'netto', 'neto', 'setoran_bersih'],
  target: ['target', 'target_amount', 'target_pendapatan', 'target_allocation', 'revenue_target'],
};
const GENERIC_NAMES = new Set(['nominal', 'amount', 'nilai', 'jumlah', 'total']);
/** Only an amount when the table has no better one. */
const TOTAL_NAMES = ['jumlah', 'total', 'jumlah_penerimaan', 'total_penerimaan', 'total_setoran', 'penerimaan'];
/** Columns nobody expects to be imported. */
const UNIMPORTANT = /^(no|nomor|no_urut|nmr|urut|persen\w*|capaian\w*|pencapaian\w*|selisih|sisa|lebih_kurang|keterangan|ket|catatan|peringkat|ranking|kode_\w+|share_15_persen)$/;

const MONTHS: Record<string, number> = {
  januari: 1, jan: 1, january: 1, februari: 2, pebruari: 2, feb: 2, peb: 2, february: 2, maret: 3, mar: 3, march: 3,
  april: 4, apr: 4, mei: 5, may: 5, juni: 6, jun: 6, june: 6, juli: 7, jul: 7, july: 7, agustus: 8, agu: 8, ags: 8, agt: 8,
  agst: 8, aug: 8, august: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, oct: 10, october: 10, november: 11,
  nopember: 11, nov: 11, nop: 11, desember: 12, des: 12, dec: 12, december: 12,
};
const LONG_MONTHS = Object.keys(MONTHS).filter((name) => name.length > 4 || name === 'mei' || name === 'juni' || name === 'juli');

export function month(year: number, monthNumber: number): string | null {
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

/** "Januari", "Jan." or 1 as a month without its year. */
export function monthOnly(value: unknown): number | null {
  const raw = text(value).toLowerCase().replace(/\.$/, '');
  if (MONTHS[raw]) return MONTHS[raw];
  return /^(0?[1-9]|1[0-2])$/.test(raw) ? Number(raw) : null;
}

// ── Units ───────────────────────────────────────────────────────────────────

const UNIT_WORDS: Record<string, number> = {
  ribu: 1e3, rb: 1e3, juta: 1e6, jt: 1e6, miliar: 1e9, milyar: 1e9, mlr: 1e9, m: 1e9, triliun: 1e12, trilyun: 1e12, t: 1e12,
};
const LONG_UNIT = '(ribu|juta|miliar|milyar|triliun|trilyun)(?:an)?';
const SHORT_UNIT = '(rb|jt|mlr|m|t)';
const RUPIAH = '(?:rp|rupiah|idr)';
const WORD_PATTERNS = [
  new RegExp(`\\b(?:dalam|dlm|satuan|${RUPIAH})\\b[\\s.:(]*${RUPIAH}?[\\s.]*${LONG_UNIT}\\b`, 'i'),
  new RegExp(`\\b${LONG_UNIT}\\s*${RUPIAH}\\b`, 'i'),
  new RegExp(`\\(\\s*x?\\s*${LONG_UNIT}\\s*\\)`, 'i'),
  new RegExp(`\\b${RUPIAH}\\.?\\s*${SHORT_UNIT}\\b\\.?`, 'i'),
];
/** "(Rp.000)", "dalam Rp 000,-", "x Rp1.000", "(000.000)". */
const ZERO_PATTERNS = [
  new RegExp(`(?:${RUPIAH}|\\bdalam\\b|\\bdlm\\b|\\()[\\s.:]*((?:000)(?:[.,]000)*)(?!\\d)`, 'i'),
  new RegExp(`(?:\\bdalam\\b|\\bdlm\\b|\\bsatuan\\b|[x×*(])[\\s.:]*${RUPIAH}?[\\s.]*1[.,](000(?:[.,]000)*)(?!\\d)`, 'i'),
];

function unitIn(value: string): Unit | null {
  for (const pattern of WORD_PATTERNS) {
    const word = pattern.exec(value)?.[1];
    if (word) return { label: value.slice(0, 80), factor: UNIT_WORDS[word.toLowerCase()] };
  }
  for (const pattern of ZERO_PATTERNS) {
    const zeros = pattern.exec(value)?.[1];
    if (zeros) return { label: value.slice(0, 80), factor: 10 ** zeros.replace(/\D/g, '').length };
  }
  return null;
}

/** The unit the texts agree on. Two different ones cannot be guessed. */
export function findUnit(texts: readonly string[]): Unit | null {
  const found = texts.flatMap((value) => unitIn(value) ?? []);
  const other = found.find((unit) => unit.factor !== found[0].factor);
  if (other) throw new UploadParseError(`Satuan nominal tidak konsisten: "${found[0].label}" dan "${other.label}".`);
  return found[0] ?? null;
}

/** "Nominal (Rp juta)" is the column "Nominal"; its unit is read separately. */
function withoutUnit(label: string): string {
  return label
    .replace(/\([^)]*\b(?:rp|rupiah|idr|ribu(?:an)?|juta(?:an)?|mil[iy]ar(?:an)?|tril[iy]un(?:an)?|jt|rb|mlr)\b[^)]*\)/gi, ' ')
    .replace(/\(\s*[x\s\d.,-]*0{3}[\s,.-]*\)/g, ' ')
    .replace(/\s+rp\.?$/i, '');
}

// ── Years and months in titles ──────────────────────────────────────────────

/** Regulations and print dates carry years that say nothing about the figures. */
const UNRELATED_YEARS = [
  /\b(?:uu|undang-undang|pp|peraturan|perda|perbup|perwal\w*|perwako|pergub|perpres|permen\w*|pmk|kepmen\w*|keputusan|sk|se)\b.*?(?<!\d)20\d{2}(?!\d)/gi,
  /\bno(?:mor|\.)?\s*\d+\S*\s*(?:tahun|thn\.?)\s*20\d{2}/gi,
  /\b(?:dicetak|cetak|diunduh|tanggal|tgl)\b.*$/gi,
];
const STATED_YEAR = /\b(?:tahun(?:\s+anggaran)?|thn\.?|t\.?\s?a\.?)\s*:?\s*(20\d{2})(?!\d)/gi;
const TWO_YEARS = /(?<!\d)20\d{2}\s*[/–-]\s*(?:20\d{2}|\d{2})(?!\d|\s*[/–-]\s*\d)/;

/** The year that the texts give: `undefined` when they mention none, `null` when they are not clear. */
export function findYear(texts: readonly string[]): number | null | undefined {
  const relevant = texts.map((value) => UNRELATED_YEARS.reduce((rest, pattern) => rest.replace(pattern, ' '), value));
  // "2025/26" covers two years, so it does not say which one a month belongs to.
  if (relevant.some((value) => TWO_YEARS.test(value))) return null;
  for (const pattern of [STATED_YEAR, /(?<!\d)(20\d{2})(?!\d)/g]) {
    const years = new Set(relevant.flatMap((value) => [...value.matchAll(pattern)].map((match) => Number(match[1]))));
    if (years.size > 0) return years.size === 1 ? [...years][0] : null;
  }
  return undefined;
}

/** The one month that titles such as "Bulan Januari 2026" are about; null for none, or for a range. */
export function findMonth(titles: readonly string[], sheetName: string): number | null {
  const mentioned = new Set(
    titles.flatMap((title) => canonical(title).split('_').filter((word) => LONG_MONTHS.includes(word)).map((word) => MONTHS[word])),
  );
  if (mentioned.size > 0) return mentioned.size === 1 ? [...mentioned][0] : null;
  const words = canonical(sheetName).split('_');
  const named = new Set(words.flatMap((word) => MONTHS[word] ?? []));
  return named.size === 1 ? [...named][0] : null;
}

/** Whether titles announce targets, revenue, or both. */
export function subjectOf(texts: readonly string[]): 'target' | 'gross' | 'both' | null {
  const words = new Set(texts.flatMap((value) => canonical(value).split('_')));
  const revenue = ['realisasi', 'penerimaan', 'setoran', 'pungutan'].some((word) => words.has(word));
  if (!words.has('target')) return revenue ? 'gross' : null;
  // "Target Penerimaan Pajak" is about targets; "Target dan Realisasi" about both.
  return words.has('realisasi') ? 'both' : 'target';
}

// ── Headings ────────────────────────────────────────────────────────────────

interface Heading {
  amount: Amount | null;
  /** The whole heading is a known name for that amount, not just a word in it. */
  exact: boolean;
  generic: boolean;
  period: string | null;
  monthNumber: number | null;
  revenueType: string | null;
}

/** Understands one heading: "Target", "Jan 2026", "Realisasi Januari", "Opsen PKB". */
function readHeading(cell: CellValue | string): Heading {
  const label = withoutUnit(text(cell));
  const name = canonical(label);
  const amount = (Object.keys(AMOUNT_NAMES) as Amount[]).find((key) => AMOUNT_NAMES[key].includes(name)) ?? null;
  if (amount) return { amount, exact: true, generic: GENERIC_NAMES.has(name), period: null, monthNumber: null, revenueType: null };

  const subject = subjectOf([label]);
  const rest = label.replace(/\b(?:target|realisasi|setoran|penerimaan|pendapatan|bulan)\b/gi, ' ').trim();
  const period = cell instanceof Date ? normalizePeriod(cell) : normalizePeriod(rest);
  const monthNumber = period ? Number(period.slice(5)) : /[a-z]/i.test(rest) ? monthOnly(rest) : null;
  return {
    amount: subject === 'target' || subject === 'gross' ? subject : null,
    exact: false,
    generic: false,
    period,
    monthNumber,
    revenueType: monthNumber ? null : typeOfHeading(label),
  };
}

const isAmountText = (cell: CellValue) => typeof readAmount(cell) === 'number';

/** A row of headings holds words, never figures. */
function isHeadingRow(row: readonly CellValue[]): boolean {
  return row.every((cell) => cell === null || cell instanceof Date || !isAmountText(cell) || normalizePeriod(cell) !== null);
}

/** The second line of a two-line heading; empty where it repeats the first (cells merged downwards). */
function secondLine(sheet: UploadSheet, rowIndex: number, labels: readonly string[], regionColumn: number): string[] | null {
  const row = sheet.rows[rowIndex];
  if (!row || !isHeadingRow(row)) return null;
  const own = row.map((cell, column) => (text(cell) === labels[column] ? '' : text(cell)));
  if (own[regionColumn] || own.every((label) => label === '')) return null;
  const understood = own.filter(Boolean).filter((label) => {
    const heading = readHeading(label);
    return heading.amount ?? heading.monthNumber ?? heading.revenueType ?? unitIn(label);
  });
  return understood.length > 0 ? own : null;
}

/** The line above the headings when it spans groups of columns, such as "Target" over January to December. */
function lineAbove(sheet: UploadSheet, rowIndex: number, labels: readonly string[], regionColumn: number): string[] {
  const row = sheet.rows[rowIndex - 1] ?? [];
  const own = labels.map((label, column) => (text(row[column]) === label ? '' : text(row[column])));
  if (own.slice(0, regionColumn + 1).some(Boolean)) return [];
  let current = '';
  return own.map((label) => (current = label || current));
}

/** Reads a table's headings at this row; null when it is not a heading row. */
export function readHeader(sheet: UploadSheet, rowIndex: number): Header | null {
  const row = sheet.rows[rowIndex];
  if (!isHeadingRow(row)) return null;
  const labels = row.map(text);
  const names = row.map((cell) => (cell instanceof Date ? '' : canonical(withoutUnit(text(cell)))));
  const columns: Partial<Record<Column, number>> = {};
  for (const column of Object.keys(COLUMN_NAMES) as Column[]) {
    const index = names.findIndex((name) => COLUMN_NAMES[column].includes(name));
    if (index >= 0) columns[column] = index;
  }
  // Older templates used "jenis_penerimaan" for what is now "sumber".
  if (columns.source === undefined && columns.type !== undefined && names[columns.type] === 'jenis_penerimaan') columns.source = columns.type;
  const regionColumn = columns.region ?? columns.codeBps ?? columns.regionId;
  if (regionColumn === undefined) return null;

  const below = secondLine(sheet, rowIndex + 1, labels, regionColumn);
  const above = lineAbove(sheet, rowIndex, labels, regionColumn);
  const width = Math.max(labels.length, below?.length ?? 0);
  const taken = new Set(Object.values(columns));
  const amounts: Partial<Record<Amount, number>> = {};
  const groups = new Map<string, ValueGroup>();
  const units = new Map<number, Unit>();
  const unused: number[] = [];
  const untitled: number[] = [];
  let genericAmount = false;
  let top: CellValue = null;

  for (let column = 0; column < width; column += 1) {
    if (taken.has(column)) {
      top = null;
      continue;
    }
    // A blank heading above a filled second line belongs to the heading on its left.
    if (labels[column] || !below?.[column]) top = row[column] ?? null;
    const label = [text(top), below?.[column]].filter(Boolean).join(' ');
    if (!label) {
      if (column > regionColumn) untitled.push(column);
      continue;
    }
    const unit = findUnit([text(top), below?.[column] ?? ''].filter(Boolean));
    if (unit) units.set(column, unit);

    const upper = readHeading(top);
    const lower = readHeading(below?.[column] ?? null);
    const span = readHeading(above[column] ?? null);
    const period = upper.period ?? lower.period;
    const monthNumber = columns.period === undefined ? upper.monthNumber ?? lower.monthNumber : null;
    const revenueType = upper.revenueType ?? lower.revenueType ?? (monthNumber ? span.revenueType : null);
    const amount = lower.amount ?? upper.amount ?? span.amount;
    // A second line that is not understood ("%", "Selisih") is not the group's amount.
    const stranger = below?.[column] && !lower.amount && !lower.monthNumber && !lower.revenueType && !unitIn(below[column]);
    if ((monthNumber || revenueType) && !stranger) {
      const spanYear = findYear([text(top), above[column] ?? '']);
      const dated = monthNumber ? period ?? (spanYear ? month(spanYear, monthNumber) : null) : null;
      const key = `${dated ?? monthNumber ?? ''}|${revenueType ?? ''}`;
      const group = groups.get(key) ?? {
        label: [upper, lower].some((heading) => heading.monthNumber || heading.revenueType) && !lower.monthNumber && !lower.revenueType ? text(top) : label,
        period: dated, monthNumber, revenueType, columns: {}, assumed: false,
      };
      const field = amount ?? 'gross';
      if (group.columns[field] !== undefined) {
        throw new UploadParseError(
          `"${group.label}" menjadi judul lebih dari satu kolom ${field === 'target' ? 'target' : 'realisasi'}, sehingga nominal yang harus disimpan tidak jelas. Sisakan satu kolom untuk setiap ${monthNumber ? 'bulan' : 'jenis'}.`,
        );
      }
      group.columns[field] = column;
      group.assumed ||= amount === null;
      groups.set(key, group);
    } else if (amount && !stranger && amounts[amount] === undefined && (lower.exact || upper.exact)) {
      amounts[amount] = column;
      if (amount === 'gross') genericAmount = upper.generic || lower.generic;
    } else unused.push(column);
  }

  if (groups.size === 0 && amounts.gross === undefined) {
    const total = unused.find((column) => TOTAL_NAMES.includes(names[column]));
    if (total !== undefined) {
      amounts.gross = total;
      genericAmount = true;
      unused.splice(unused.indexOf(total), 1);
    }
  }
  if (groups.size === 0 && amounts.gross === undefined && amounts.target === undefined) return null;
  const typesOnly = [...groups.values()].filter((group) => group.monthNumber === null);
  if (typesOnly.length > 0 && amounts.gross !== undefined) {
    throw new UploadParseError(
      `Berkas memiliki kolom ${typesOnly.map((group) => group.label).join(', ')} di samping kolom "${labels[amounts.gross]}", sehingga nominal yang harus disimpan tidak jelas. Hapus kolom jumlahnya, atau pakai satu kolom Nominal dan kolom Jenis.`,
    );
  }
  // Next to months, a single amount column can only be a sum of them.
  if (groups.size > 0) unused.push(...Object.values(amounts));
  return {
    rowIndex,
    firstDataRow: rowIndex + (below ? 2 : 1),
    labels,
    names: Array.from({ length: width }, (_, column) => names[column] || canonical(below?.[column] ?? '')),
    columns,
    amounts: groups.size > 0 ? {} : amounts,
    genericAmount,
    groups: [...groups.values()],
    units,
    unused: unused.filter((column) => !UNIMPORTANT.test(names[column] ?? '') && !(groups.size > 0 && TOTAL_NAMES.includes(names[column] ?? '')) && !/%/.test(labels[column] ?? '')),
    untitled,
  };
}
