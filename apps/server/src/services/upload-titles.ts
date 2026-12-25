import { canonical, text } from './upload-text';

/** What titles, sheet names and headings say about the year, the month and the kind of figures. */

export const MONTHS: Record<string, number> = {
  januari: 1, jan: 1, january: 1, februari: 2, pebruari: 2, feb: 2, peb: 2, february: 2, maret: 3, mar: 3, march: 3,
  april: 4, apr: 4, mei: 5, may: 5, juni: 6, jun: 6, june: 6, juli: 7, jul: 7, july: 7, agustus: 8, agu: 8, ags: 8, agt: 8,
  agst: 8, aug: 8, august: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, oct: 10, october: 10, november: 11,
  nopember: 11, nov: 11, nop: 11, desember: 12, des: 12, dec: 12, december: 12,
};
/** Short names are ordinary words or names too often to count in a sentence. */
const LONG_MONTHS = Object.keys(MONTHS).filter((name) => name.length > 4 || ['mei', 'juni', 'juli'].includes(name));

const MONTH = `(?:${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')})`;
const YEAR = '(?:20\\d{2})';
const TO = '(?:s\\s?[./]?\\s?d\\b\\.?|sampai(?:\\s+dengan)?|hingga|[-–])';
/** "1 s.d. 31 Januari 2026", "1 Januari - 31 Januari 2026": a month written as its days. */
const DAY_RANGE = new RegExp(`(?:\\b(?:tanggal|tgl\\.?|periode)\\s+)?\\b0?1(?:\\s+(${MONTH}))?(?:\\s+${YEAR})?\\s*${TO}\\s*(?:2[89]|3[01])\\s+(${MONTH})\\s+(${YEAR})`, 'gi');
/** "per 31 Desember 2026": the state of the year up to that day. */
const AS_OF = new RegExp(`\\b(?:per|posisi|keadaan|${TO})\\s*(?:tanggal\\s+)?\\d{1,2}\\s+(${MONTH})\\s+(${YEAR})`, 'gi');
/** Print dates, signatures and regulations carry dates that say nothing about the figures. */
const UNRELATED = [
  new RegExp(`\\b\\d{1,2}[\\s-]+${MONTH}[\\s-]+${YEAR}`, 'gi'),
  /\b\d{1,2}[/.-]\d{1,2}[/.-]20\d{2}\b/g,
  /\b20\d{2}-\d{1,2}-\d{1,2}\b/g,
  /\b(?:uu|undang-undang|pp|peraturan|perda|perbup|perwal\w*|perwako|pergub|perpres|permen\w*|pmk|kepmen\w*|keputusan|sk|se(?=\s*(?:no|nomor|menteri|mendagri|menkeu|gubernur|\d)))\b.*?(?<!\d)20\d{2}(?!\d)/gi,
  /\bno(?:mor|\.)?\s*\d+\S*\s*(?:tahun|thn\.?)\s*20\d{2}/gi,
  /\b(?:dicetak|cetak|diunduh)\b.*$/gi,
];
const STATED_YEAR = /\b(?:tahun(?:\s+anggaran)?|thn\.?|t\.?\s?a\.?)\s*:?\s*(20\d{2})(?!\d)/gi;
const TWO_YEARS = /(?<!\d)20\d{2}\s*[/–-]\s*(?:20\d{2}|\d{2})(?!\d|\s*[/–-]\s*\d)/;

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
  // The same after a detour through CSV.
  if (/^\d{4}\.1$/.test(raw)) return null;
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

const CUMULATIVE = /\b(?:kumulatif|akumulasi|akumulatif|komulatif)\b/i;
const UP_TO = /(?:\bs\s?[./]\s?d\b\.?|\bsampai\s+dengan\b|\bhingga\b)/i;
const MONTH_NAME = new RegExp(`\\b(?:${LONG_MONTHS.join('|')})\\b`, 'i');

/** The text with dates that name a whole month reduced to it, and unrelated dates removed. */
function relevant(value: string): string {
  const months = value
    .replace(DAY_RANGE, (whole, first: string | undefined, last: string, year: string) =>
      !first || MONTHS[first.toLowerCase()] === MONTHS[last.toLowerCase()] ? `${last} ${year}` : `${first} ${last} ${year}`)
    .replace(AS_OF, (_whole, name: string, year: string) => `${name} ${year}`);
  const cleaned = UNRELATED.reduce((rest, pattern) => rest.replace(pattern, ' '), months);
  // "Periode 2026-01"
  return cleaned.replace(/(?<![\d-])(20\d{2})-(0[1-9]|1[0-2])(?![\d-])/g, (_whole, year: string, number: string) => `${LONG_MONTHS.find((name) => MONTHS[name] === Number(number))} ${year}`);
}

/** The year that the texts give: `undefined` when they mention none, `null` when they are not clear. */
export function findYear(texts: readonly string[]): number | null | undefined {
  const lines = texts.map(relevant);
  // "2025/26" covers two years, so it does not say which one a month belongs to.
  if (lines.some((value) => TWO_YEARS.test(value))) return null;
  for (const pattern of [STATED_YEAR, /(?<!\d)(20\d{2})(?!\d)/g]) {
    const years = new Set(lines.flatMap((value) => [...value.matchAll(pattern)].map((match) => Number(match[1]))));
    if (years.size > 0) return years.size === 1 ? [...years][0] : null;
  }
  return undefined;
}

/** The one month that titles are about; `null` for several, `undefined` for none. */
export function findMonth(titles: readonly string[]): number | null | undefined {
  const mentioned = new Set(
    titles.flatMap((title) => canonical(relevant(title)).split('_').filter((word) => LONG_MONTHS.includes(word)).map((word) => MONTHS[word])),
  );
  return mentioned.size === 0 ? undefined : mentioned.size === 1 ? [...mentioned][0] : null;
}

/** The month a sheet is named after; short names count here. */
export function monthOfSheet(name: string): number | undefined {
  const named = new Set(canonical(name).split('_').flatMap((word) => MONTHS[word] ?? []));
  return named.size === 1 ? [...named][0] : undefined;
}

/** Agencies and addresses. Their names speak of taxes and budgets, but not of this table. */
const AGENCY = /^\s*(?:pemerintah|pemprov|pemkab|pemkot|badan|dinas|kantor|bidang|sub\s?bidang|seksi|sekretariat|upt\w*|bapenda|bpkad|bppkad|kementerian)\b/i;
const ADDRESS = /^\s*(?:jalan|jl|telp|telepon|fax|email|website|laman|alamat)\b/i;
/** Everything from the regulation to the end; what stands before it may be the title. */
const REGULATION = /\b(?:(?:berdasarkan|sesuai|menurut|mengingat|dasar)\b.*?)?\b(?:perda|peraturan|undang-undang|pergub|perbup|perwal\w*|permen\w*|keputusan)\b.*$/i;
/** Words with which the title itself begins, behind the name of the agency. */
const CONTENT = /\b(?:laporan|rekap\w*|realisasi|target|daftar|data|tabel|rincian|perbandingan)\b/i;
/** Remarks and page marks. "Catatan: BBNKB dilaporkan terpisah" says nothing about the next table. */
const REMARK = /^\s*(?:\*+\)?|(?:catatan|keterangan|ket|note|nb|sumber|halaman|page|lanjutan|sambungan|bersambung|dicetak|diunduh)\b|hal\.?\s*:?\s*\d)/i;

/** What a line above a table says about it, without letterhead, legal grounds and remarks. */
export function titleContent(line: string): string {
  if (REMARK.test(line)) return '';
  return line
    .split(/(\s[-–|]\s|[();])/)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      if (ADDRESS.test(part)) return '';
      const title = part.replace(REGULATION, ' ');
      if (!AGENCY.test(title)) return title;
      const from = title.search(CONTENT);
      return from < 0 ? '' : title.slice(from);
    })
    .join('')
    .replace(/\(\s*\)/g, ' ')
    .replace(/^[\s\-–|;]+|[\s\-–|;]+$/g, '')
    .replace(/\s+/g, ' ');
}

/** "Realisasi pajak daerah (tidak termasuk PKB)" is not about PKB. */
export const withoutExclusions = (line: string) => line.replace(/\b(?:tidak termasuk|belum termasuk|di\s?luar|selain|kecuali|tanpa)\b[^()]*/gi, ' ');

export type Subject = 'target' | 'gross' | 'both' | null;

const REVENUE = '(?:pendapatan|penerimaan|setoran|pajak|pkb|bbnkb|pbb|bphtb|opsen)';
/** "Rencana Penerimaan", "Anggaran Kas Pendapatan"; not "Penerimaan (APBD)" or "Penerimaan TA 2026". */
const PLANNED = new RegExp(`\\b(?:rencana|anggaran|pagu|proyeksi|estimasi)\\s+(?:\\w+\\s+)?${REVENUE}\\b`, 'i');

/** Whether texts announce targets, revenue, or both. */
export function subjectOf(texts: readonly string[]): Subject {
  const lines = texts.map(titleContent);
  const words = new Set(lines.flatMap((value) => canonical(value).split('_')));
  // "Target dan Realisasi" is about both; "Realisasi Anggaran" is not.
  if (words.has('realisasi')) return words.has('target') ? 'both' : 'gross';
  if (words.has('target') || lines.some((value) => PLANNED.test(value))) return 'target';
  return ['penerimaan', 'setoran', 'pungutan'].some((word) => words.has(word)) ? 'gross' : null;
}

/**
 * Whether figures run on from the start of the year: `yes`, or `maybe` for
 * "s.d. Maret" and "per 31 Maret", which people also write above monthly tables.
 * "Januari s.d. Maret" is a range of columns.
 */
export function cumulativeIn(value: string): 'yes' | 'maybe' | null {
  if (CUMULATIVE.test(value)) return 'yes';
  const single = value.replace(DAY_RANGE, (whole, first: string | undefined, last: string) =>
    !first || MONTHS[first.toLowerCase()] === MONTHS[last.toLowerCase()] ? ' ' : whole);
  AS_OF.lastIndex = 0;
  if (AS_OF.test(single)) return 'maybe';
  const at = single.search(UP_TO);
  return at >= 0 && !MONTH_NAME.test(single.slice(0, at)) ? 'maybe' : null;
}
