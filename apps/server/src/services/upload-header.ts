import { typeOfHeading } from './revenue-type-names';
import { readAmount } from './upload-amount';
import { UploadParseError, type CellValue, type UploadSheet } from './upload-file';
import { canonical, quoted, text } from './upload-text';
import { cumulativeIn, findYear, month, monthOnly, normalizePeriod, subjectOf } from './upload-titles';
import { findUnit, namesCurrencyOnly, withoutUnit, type Unit } from './upload-units';

/** Reads the headings of a table: which column holds what, for which month and which type. */

export type Amount = 'gross' | 'share' | 'net' | 'target';
type Column = 'regionId' | 'codeBps' | 'province' | 'region' | 'period' | 'year' | 'type' | 'source';

/** The columns of one month, one revenue type and/or one year. */
export interface ValueGroup {
  label: string;
  /** Null while the heading leaves out the year, or when the group is no month. */
  period: string | null;
  monthNumber: number | null;
  year: number | null;
  revenueType: string | null;
  columns: Partial<Record<Amount, number>>;
  /** No heading says whether these are targets or revenue. */
  assumed: boolean;
}

export interface Header {
  /** Lines before this one are titles. */
  titleEnd: number;
  firstDataRow: number;
  /** Every column's full title: "Januari Target" for "Target" below "Januari". */
  titles: string[];
  names: string[];
  columns: Partial<Record<Column, number>>;
  /** For a table with one amount per row. */
  amounts: Partial<Record<Amount, number>>;
  /** "Nominal" or "Jumlah" may be a target when the title says so; "Realisasi" may not. */
  genericAmount: boolean;
  /** For a table with a column for every month, type or year. */
  groups: ValueGroup[];
  /** The one year that all amount headings name. */
  year: number | null;
  units: ReadonlyMap<number, Unit>;
  /** Columns whose title says "(Rp)" and no more. */
  plainRupiah: ReadonlySet<number>;
  /** Titled columns that are not imported and might matter to the person who made the file. */
  unused: number[];
  /** Columns that are left out on purpose: numbering, percentages, sums of the months next to them. */
  understood: ReadonlySet<number>;
  /** A target for the whole year in a table of months. Petakeu keeps targets by month. */
  yearlyTarget: number | null;
  /** A heading above the amounts that is not understood: possibly a type we do not know. */
  unknownParent: string | null;
}

const COLUMN_NAMES: Record<Column, readonly string[]> = {
  regionId: ['region_id'],
  codeBps: ['kode_bps', 'code_bps', 'bps_code', 'kode_daerah', 'kode_wilayah', 'kode', 'kode_kab_kota', 'region_code'],
  province: ['provinsi', 'province', 'nama_provinsi', 'prov', 'province_name'],
  region: [
    'nama_wilayah', 'nama_daerah', 'nama_kabupaten', 'nama_kota', 'nama_kabupaten_kota', 'nama_kab_kota', 'kabupaten', 'kota',
    'kabupaten_kota', 'kab_kota', 'kabupaten_dan_kota', 'daerah_kabupaten_kota', 'provinsi_kabupaten_kota', 'pemerintah_daerah', 'nama_pemda',
    'nama_pemerintah_daerah', 'daerah', 'pemda', 'regency_city', 'regency', 'city', 'region', 'region_name', 'wilayah',
  ],
  period: ['periode', 'period', 'bulan', 'month', 'period_id', 'masa'],
  year: ['tahun', 'thn', 'year', 'tahun_anggaran', 'ta'],
  type: ['jenis', 'jenis_pajak', 'jenis_pendapatan', 'jenis_penerimaan', 'jenis_setoran', 'revenue_type', 'tipe_penerimaan'],
  source: ['sumber', 'source', 'payment_source'],
};
const AMOUNT_NAMES: Record<Amount, readonly string[]> = {
  gross: [
    'gross', 'gross_amount', 'gross_setoran', 'setoran_bruto', 'setoran_gross', 'jumlah_setoran', 'setoran', 'realisasi', 'bruto', 'revenue',
    'realisasi_penerimaan', 'realisasi_setoran', 'realisasi_pendapatan', 'realisasi_pajak', 'jumlah_realisasi', 'total_realisasi',
    'realisasi_sementara', 'nilai_setoran', 'nominal_setoran', 'nominal', 'amount', 'nilai',
  ],
  share: [
    'share', 'share_amount', 'provincial_share', 'province_share', 'provincial_share_15', 'provincial_share_15_percent', 'share_15',
    'bagi_hasil', 'bagi_hasil_15', 'porsi_provinsi', 'bagian_provinsi', 'cut_amount', 'potongan', 'potongan_15',
  ],
  net: ['net', 'net_amount', 'net_revenue', 'revenue_net', 'net_revenue_idr', 'penerimaan_bersih', 'netto', 'neto', 'setoran_bersih'],
  target: [
    'target', 'target_amount', 'target_pendapatan', 'target_penerimaan', 'target_setoran', 'target_allocation', 'revenue_target',
    'anggaran', 'pagu', 'pagu_anggaran', 'rencana', 'rencana_penerimaan', 'rencana_pendapatan', 'anggaran_pendapatan', 'apbd',
  ],
};
const GENERIC_NAMES = new Set(['nominal', 'amount', 'nilai', 'jumlah', 'total']);
/** Only an amount when the table has no better one. */
const TOTAL_NAMES = ['jumlah', 'total', 'jumlah_penerimaan', 'total_penerimaan', 'total_setoran', 'penerimaan'];
/** Numbering and remarks, which never have headings of their own below them. */
const MARGIN = /^(no|nomor|no_urut|nmr|urut|keterangan|ket|catatan)$/;
/** Columns nobody expects to be imported. */
const UNIMPORTANT = /^(no|nomor|no_urut|nmr|urut|persen\w*|capaian\w*|pencapaian\w*|selisih\w*|sisa\w*|lebih_kurang|rata_rata\w*|rerata\w*|kenaikan\w*|penurunan\w*|naik_turun|pertumbuhan\w*|keterangan|ket|catatan|peringkat|ranking|kode_\w+|share_15_persen)$/;

/** What a single heading cell says. */
interface Part {
  text: string;
  /** Everything but `plain` is a figure that people add for reading and that is not imported. */
  kind: 'plain' | 'percent' | 'cumulative' | 'previous' | 'sum' | 'aside';
  amount: Amount | null;
  /** The cell is a known name for that amount, not just a text with the word in it. */
  exact: boolean;
  generic: boolean;
  /** "Jumlah": the amount itself, or a sum of the columns next to it. */
  total: boolean;
  period: string | null;
  monthNumber: number | null;
  year: number | null;
  revenueType: string | null;
  unit: Unit | null;
  plainRupiah: boolean;
  /** Says nothing we understand, or something besides what we understand. */
  unknown: boolean;
}

const PERCENT = /\(\s*%\s*\)|^\s*%|%\s*$|\bpersen|\bcapaian|\bpencapaian/i;
const PREVIOUS = /\b(?:bulan|tahun|periode|triwulan)\s+(?:yang\s+)?(?:lalu|sebelumnya)\b/i;
const SUM = /\b(?:triwulan|tw|semester|smt|kuartal|caturwulan)\b/i;
/** Words around a month, year or type that do not change what the figures are. */
const FILLERS = /\b(?:target|realisasi|setoran|penerimaan|pendapatan|anggaran|rencana|pagu|proyeksi|estimasi|bulan\s+ini|bulan|masa|tahun(?:\s+anggaran)?|thn\.?|t\.?\s?a\.?(?=\s*20))\b/gi;

function amountNamed(name: string): Amount | null {
  return (Object.keys(AMOUNT_NAMES) as Amount[]).find((key) => AMOUNT_NAMES[key].includes(name)) ?? null;
}

function readPart(cell: CellValue): Part {
  const raw = text(cell);
  const label = cell instanceof Date ? raw : withoutUnit(raw);
  const base: Part = {
    text: raw, kind: 'plain', amount: null, exact: false, generic: false, total: false, period: null, monthNumber: null, year: null, revenueType: null,
    unit: cell instanceof Date ? null : findUnit([raw]), plainRupiah: namesCurrencyOnly(raw), unknown: false,
  };
  if (cell instanceof Date) {
    const period = normalizePeriod(cell);
    return { ...base, period, monthNumber: period ? Number(period.slice(5)) : null };
  }
  // "(Rp)" or "(dalam jutaan)" on a line of its own.
  if (!label) return base;
  // "Capaian (Rp)" is what was collected, "Capaian (%)" how much of the target that is.
  if (/^(?:pen)?capaian\b/i.test(label) && !/%|\bpersen/i.test(label) && (base.plainRupiah || base.unit)) return { ...base, amount: 'gross', exact: true };
  if (PERCENT.test(label) && !/\d\s*%/.test(label)) return { ...base, kind: 'percent' };
  if (PREVIOUS.test(label)) return { ...base, kind: 'previous' };
  if (cumulativeIn(label)) return { ...base, kind: 'cumulative' };
  if (SUM.test(label)) return { ...base, kind: 'sum' };
  if (UNIMPORTANT.test(canonical(label))) return { ...base, kind: 'aside' };
  if (TOTAL_NAMES.includes(canonical(label))) return { ...base, total: true };

  const year = findYear([label]) ?? null;
  const undated = year === null ? label : label.replace(new RegExp(`(?:\\b(?:tahun(?:\\s+anggaran)?|thn\\.?|t\\.?\\s?a\\.?)\\s*)?${year}`, 'i'), ' ');
  const name = canonical(undated);
  const named = amountNamed(name) ?? (/^(?:realisasi_|penerimaan_|setoran_)?bulan_ini$/.test(name) ? 'gross' : null);
  if (named) return { ...base, amount: named, exact: true, generic: GENERIC_NAMES.has(name) || name === 'bulan_ini', year };

  const subject = subjectOf([label]);
  const rest = label.replace(FILLERS, ' ').replace(/\s+/g, ' ').trim();
  const period = normalizePeriod(rest);
  const bare = undated.replace(FILLERS, ' ').trim();
  const monthNumber = period ? Number(period.slice(5)) : /[a-z]/i.test(bare) ? monthOnly(bare) : null;
  const revenueType = monthNumber ? null : typeOfHeading(undated);
  return {
    ...base, period, monthNumber, year, revenueType,
    amount: subject === 'target' || subject === 'gross' ? subject : null,
    unknown: !monthNumber && !revenueType && canonical(bare) !== '',
  };
}

const isAmountText = (cell: CellValue) => typeof readAmount(cell) === 'number';
const isYear = (cell: CellValue) => /^(?:19|20)\d{2}$/.test(text(cell));

/** A row of headings holds words, never figures. */
function isHeadingRow(row: readonly CellValue[]): boolean {
  return row.every((cell) => cell === null || cell instanceof Date || !isAmountText(cell) || isYear(cell) || normalizePeriod(cell) !== null);
}

/** Region tables have at most this many lines above or below the one that names the region. */
const MORE_LINES = 2;

/**
 * Lines below the one that names the region, such as "Target | Realisasi" below the
 * months. Cells that repeat the line above (merged downwards) say nothing new.
 */
function linesBelow(sheet: UploadSheet, rowIndex: number, fixed: readonly number[]): string[][] {
  const lines: string[][] = [];
  let above = sheet.rows[rowIndex].map(text);
  while (lines.length < MORE_LINES) {
    const row = sheet.rows[rowIndex + lines.length + 1];
    if (!row || !isHeadingRow(row)) break;
    const own = row.map((cell, column) => (text(cell) === above[column] ? '' : text(cell)));
    if (own.every((label) => label === '') || fixed.some((column) => own[column]) || own.some((label) => /^nihil$/i.test(label))) break;
    lines.push(own);
    above = above.map((label, column) => own[column] || label);
  }
  return lines;
}

/** Lines above it that span groups of columns, such as "Target" over January to December. A sentence there is a title. */
function linesAbove(sheet: UploadSheet, rowIndex: number, labels: readonly string[], regionColumn: number): string[][] {
  const lines: string[][] = [];
  while (lines.length < MORE_LINES) {
    const row = sheet.rows[rowIndex - lines.length - 1];
    if (!row) break;
    const own = Array.from({ length: Math.max(labels.length, row.length) }, (_, column) => (text(row[column]) === labels[column] ? '' : text(row[column])));
    const filled = [...new Set(own.filter(Boolean))];
    if (filled.length < 2 || own.slice(0, regionColumn + 1).some(Boolean) || !isHeadingRow(row)) break;
    // "Bulan Januari 2026" and "(dalam ribuan rupiah)" side by side are two titles. Headings are at least two of a kind.
    const headings = filled.map(readPart).filter((part) => part.amount || part.monthNumber || part.revenueType || part.total || (part.year && !part.unknown));
    if (headings.length < 2 || filled.some((label) => label.endsWith(':'))) break;
    lines.unshift(own);
  }
  return lines;
}

/** The headings over each column from top to bottom. An empty cell belongs to the heading on its left when there is a line below it. */
function headingPaths(lines: readonly string[][], fixed: ReadonlySet<number>, regionLine: number, width: number): string[][] {
  const filled = lines.map((line) => Array.from({ length: width }, (_, column) => line[column] ?? ''));
  for (let level = 0; level < filled.length - 1; level += 1) {
    for (let column = 1; column < width; column += 1) {
      if (filled[level][column] || fixed.has(column) || fixed.has(column - 1)) continue;
      const spans = level < regionLine ? filled[regionLine][column] !== '' : lines.slice(level + 1).some((line) => (line[column] ?? '') !== '');
      const sameParent = filled.slice(0, level).every((line) => line[column] === line[column - 1]);
      if (spans && sameParent) filled[level][column] = filled[level][column - 1];
    }
  }
  return Array.from({ length: width }, (_, column) => filled.map((line) => line[column]).filter((label, index, path) => label !== '' && label !== path[index - 1]));
}

/** What a column holds, from all its headings together. The lowest one that says something decides. */
function readColumn(path: readonly CellValue[]) {
  const parts = path.map(readPart);
  const last = <K extends keyof Part>(key: K) => [...parts].reverse().find((part) => part[key])?.[key] ?? null;
  const words = parts.filter((part) => part.kind !== 'plain' || !(part.unit || part.plainRupiah) || part.amount || part.monthNumber || part.revenueType || part.year || part.total || part.unknown);
  const leaf = words[words.length - 1];
  const parent = words.slice(0, -1).find((part) => part.unknown) ?? null;
  return {
    kind: parts.find((part) => part.kind !== 'plain')?.kind ?? 'plain',
    amount: last('amount') as Amount | null,
    exact: parts.some((part) => part.exact),
    generic: parts.some((part) => part.exact) && parts.filter((part) => part.exact).every((part) => part.generic),
    period: last('period') as string | null,
    monthNumber: last('monthNumber') as number | null,
    year: last('year') as number | null,
    revenueType: last('revenueType') as string | null,
    unit: findUnit(parts.flatMap((part) => (part.unit ? [part.text] : []))),
    plainRupiah: parts.some((part) => part.plainRupiah),
    total: Boolean(leaf?.total),
    /** "Target" or "Realisasi" below "Jumlah". */
    sumOfOthers: parts.some((part) => part.total),
    unknown: !leaf || leaf.unknown,
    parent: parent?.text ?? null,
    /** The heading that names the month, type or year; the ones below only say "Target" or "Realisasi". */
    subject: [...parts].reverse().find((part) => part.monthNumber || part.revenueType || part.year)?.text ?? '',
  };
}

const holdsFigures = (sheet: UploadSheet, column: number, from: number) => sheet.rows.slice(from).some((row) => isAmountText(row[column] ?? null));

/** Reads a table's headings at this row; null when it is not a heading row. */
export function readHeader(sheet: UploadSheet, rowIndex: number): Header | null {
  const row = sheet.rows[rowIndex];
  if (!isHeadingRow(row)) return null;
  const labels = row.map(text);
  const own = row.map((cell) => (cell instanceof Date ? '' : canonical(withoutUnit(text(cell)))));
  const columns: Partial<Record<Column, number>> = {};
  for (const column of Object.keys(COLUMN_NAMES) as Column[]) {
    // "Kabupaten/Kota se-Jawa Tengah" is still the column of regions.
    const index = own.findIndex((name) => COLUMN_NAMES[column].includes(column === 'region' ? name.replace(/_se_.+$/, '') : name));
    if (index >= 0) columns[column] = index;
  }
  // Older templates used "jenis_penerimaan" for what is now "sumber".
  if (columns.source === undefined && columns.type !== undefined && own[columns.type] === 'jenis_penerimaan') columns.source = columns.type;
  const regionColumn = columns.region ?? columns.codeBps ?? columns.regionId;
  if (regionColumn === undefined) return null;

  const taken = new Set(Object.values(columns));
  const fixed = [...taken, ...own.flatMap((name, column) => (MARGIN.test(name) ? [column] : []))];
  const above = linesAbove(sheet, rowIndex, labels, regionColumn);
  const below = linesBelow(sheet, rowIndex, fixed);
  const width = Math.max(labels.length, ...below.map((line) => line.length));
  const firstDataRow = rowIndex + 1 + below.length;
  const paths = headingPaths([...above, labels, ...below], new Set(fixed), above.length, width);
  // Dates keep their own type: "Jan-26" is one when Excel recognised it.
  const cellPath = (column: number): CellValue[] =>
    paths[column].map((label) => (row[column] instanceof Date && label === labels[column] ? row[column] : label));
  const titles = paths.map((path) => path.join(' '));
  const names = paths.map((path, column) => own[column] || canonical(path.join(' ')));

  const amounts: Partial<Record<Amount, number>> = {};
  const groups = new Map<string, ValueGroup>();
  const units = new Map<number, Unit>();
  const plainRupiah = new Set<number>();
  const understood = new Set<number>(fixed);
  const unused: number[] = [];
  const cumulative: number[] = [];
  const previous: number[] = [];
  const sums: number[] = [];
  const years = new Map<number, number>();
  const parents = new Map<number, string>();
  const generic = new Set<number>();
  const unclear = (first: number, second: number, what: string): never => {
    throw new UploadParseError(
      `${titles[first] === titles[second] ? `"${titles[first]}" menjadi judul lebih dari satu kolom` : `Kolom ${quoted([titles[first], titles[second]])} sama-sama berisi`} ${what}, sehingga nominal yang harus disimpan tidak jelas. Sisakan satu kolom.`,
    );
  };

  const read = paths.map((path, column) => (fixed.includes(column) || path.length === 0 ? null : readColumn(cellPath(column))));
  const typed = read.some((meaning) => meaning?.revenueType);
  read.forEach((meaning, column) => {
    if (!meaning) return;
    if (meaning.unit) units.set(column, meaning.unit);
    if (meaning.plainRupiah) plainRupiah.add(column);
    if (meaning.kind !== 'plain') {
      if (meaning.kind === 'cumulative') cumulative.push(column);
      if (meaning.kind === 'previous') previous.push(column);
      if (meaning.kind === 'sum') sums.push(column);
      understood.add(column);
      return;
    }
    const monthNumber = columns.period === undefined ? meaning.monthNumber : null;
    // "Jumlah" below a month or "Realisasi" is the amount, unless the parts next to it are types.
    if (meaning.sumOfOthers && typed) {
      understood.add(column);
      return;
    }
    if (meaning.total && (typed || paths[column].length === 1)) {
      if (typed) understood.add(column);
      else unused.push(column);
      return;
    }
    // Next to columns of known types, one below an unknown heading is another type.
    if (meaning.unknown || (meaning.parent && typed && !meaning.revenueType)) {
      unused.push(column);
      return;
    }
    if (monthNumber || meaning.revenueType) {
      const dated = monthNumber ? meaning.period ?? (meaning.year ? month(meaning.year, monthNumber) : null) : null;
      const key = [dated ?? monthNumber ?? '', meaning.revenueType ?? '', monthNumber ? '' : meaning.year ?? ''].join('|');
      const group = groups.get(key) ?? {
        label: meaning.subject, period: dated, monthNumber, year: meaning.year, revenueType: meaning.revenueType, columns: {}, assumed: false,
      };
      const field = meaning.amount ?? 'gross';
      const other = group.columns[field];
      if (other !== undefined) {
        // One heading merged over two columns, of which one is empty.
        if (titles[other] === titles[column] && !holdsFigures(sheet, column, firstDataRow)) return void understood.add(column);
        if (titles[other] !== titles[column] || holdsFigures(sheet, other, firstDataRow)) {
          if (/\bopsen\b/i.test(titles[other]) !== /\bopsen\b/i.test(titles[column])) {
            throw new UploadParseError(`Berkas memuat ${quoted([titles[other], titles[column]])}. Pajak provinsi dan opsennya adalah uang yang berbeda, sehingga harus diunggah dalam berkas terpisah dengan sumber yang berbeda.`);
          }
          unclear(other, column, field === 'target' ? 'target' : 'realisasi');
        }
      }
      group.columns[field] = column;
      group.assumed ||= meaning.amount === null;
      groups.set(key, group);
      return;
    }
    if (!meaning.amount || !(meaning.exact || meaning.total)) {
      unused.push(column);
      return;
    }
    if (meaning.year) years.set(column, meaning.year);
    if (meaning.parent) parents.set(column, meaning.parent);
    const other = amounts[meaning.amount];
    if (other === undefined) {
      amounts[meaning.amount] = column;
    } else if (years.get(other) && meaning.year && years.get(other) !== meaning.year) {
      // "Realisasi 2025" next to "Realisasi 2026": handled below, one group for each year.
    } else if (paths[other][0] === paths[column][0]) {
      if (!holdsFigures(sheet, column, firstDataRow)) return void understood.add(column);
      if (holdsFigures(sheet, other, firstDataRow)) unclear(other, column, meaning.amount === 'target' ? 'target' : 'realisasi');
      amounts[meaning.amount] = column;
    } else if (generic.has(other) && !meaning.generic) {
      amounts[meaning.amount] = column;
      unused.push(other);
    } else unused.push(column);
    if (meaning.generic) generic.add(column);
  });

  const distinctYears = new Set(years.values());
  if (distinctYears.size > 1 && groups.size === 0) {
    for (const [column, year] of years) {
      const meaning = read[column]!;
      const group = groups.get(String(year)) ?? { label: String(year), period: null, monthNumber: null, year, revenueType: null, columns: {}, assumed: false };
      group.columns[meaning.amount!] = column;
      groups.set(String(year), group);
    }
    for (const column of years.keys()) if (unused.includes(column)) unused.splice(unused.indexOf(column), 1);
  }
  const distinctParents = [...new Set(parents.values())];
  if (distinctParents.length > 1) {
    throw new UploadParseError(`Judul ${quoted(distinctParents)} di atas kolom nominal tidak dikenali sebagai jenis penerimaan. Pakai PBB-P2, BPHTB, PKB, atau BBNKB, atau pisahkan berkasnya.`);
  }

  if (groups.size === 0 && amounts.gross === undefined) {
    const total = cumulative.length > 0 ? undefined : unused.find((column) => TOTAL_NAMES.includes(names[column]));
    if (total !== undefined) {
      amounts.gross = total;
      generic.add(total);
      unused.splice(unused.indexOf(total), 1);
    }
  }
  if (amounts.gross === undefined && ![...groups.values()].some((group) => group.columns.gross !== undefined)) {
    const only = cumulative[0] ?? sums[0];
    if (only !== undefined) {
      throw new UploadParseError(
        `Kolom "${titles[only].slice(0, 80)}" berisi angka ${cumulative.length > 0 ? 'kumulatif' : 'beberapa bulan'}. Petakeu menyimpan angka setiap bulan, jadi gunakan berkas berisi realisasi per bulan.`,
      );
    }
  }
  // Next to "s.d. bulan ini" or a column for every month, a single target is the one of the year. So are
  // "Target 2026" beside a plain "Realisasi", and a budget, which regions adopt by year.
  let yearlyTarget: number | null = null;
  const { target, gross } = amounts;
  const monthly = [...groups.values()].some((group) => group.monthNumber !== null);
  if (target !== undefined && (gross === undefined
    ? monthly
    : cumulative.length + previous.length > 0 || (years.has(target) && !years.has(gross)) || /\b(?:apbd|pagu|(?<!tahun )anggaran)\b/i.test(titles[target]))) {
    yearlyTarget = target;
    delete amounts.target;
    understood.add(target);
  }
  if (groups.size === 0 && amounts.gross === undefined && amounts.target === undefined) return null;
  const typesOnly = [...groups.values()].filter((group) => group.monthNumber === null && group.revenueType !== null);
  if (typesOnly.length > 0 && amounts.gross !== undefined) {
    throw new UploadParseError(
      `Berkas memiliki kolom ${typesOnly.map((group) => group.label).join(', ')} di samping kolom "${titles[amounts.gross]}", sehingga nominal yang harus disimpan tidak jelas. Hapus kolom jumlahnya, atau pakai satu kolom Nominal dan kolom Jenis.`,
    );
  }
  // Next to months, a single amount column can only be a sum of them.
  if (groups.size > 0 && distinctYears.size <= 1) unused.push(...Object.values(amounts));
  const isTotal = (column: number) => groups.size > 0 && TOTAL_NAMES.includes(names[column] ?? '');
  for (const column of unused) if (UNIMPORTANT.test(names[column] ?? '') || isTotal(column)) understood.add(column);
  return {
    titleEnd: rowIndex - above.length,
    firstDataRow,
    titles,
    names,
    columns,
    amounts: groups.size > 0 ? {} : amounts,
    genericAmount: amounts.gross !== undefined && generic.has(amounts.gross),
    groups: [...groups.values()],
    year: distinctYears.size === 1 ? [...distinctYears][0] : null,
    units,
    plainRupiah,
    unused: unused.filter((column) => !understood.has(column)),
    understood,
    unknownParent: distinctParents[0] ?? null,
    yearlyTarget,
  };
}
