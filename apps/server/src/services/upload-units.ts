import { UploadParseError } from './upload-file';

/** Finds statements such as "dalam jutaan rupiah", "(Rp'000)" or "(x 1.000)" in titles and headings. */

export interface Unit {
  label: string;
  /** 1 when the text says that amounts are in plain rupiah. */
  factor: number;
}

interface Phrase {
  start: number;
  end: number;
  factor: number;
  /** Only "Rp": names the currency, and says nothing about thousands or millions. */
  currencyOnly: boolean;
}

const LONG_UNITS: Record<string, number> = {
  ribu: 1e3, ribuan: 1e3, thousand: 1e3, thousands: 1e3,
  juta: 1e6, jutaan: 1e6, million: 1e6, millions: 1e6,
  miliar: 1e9, miliaran: 1e9, milyar: 1e9, milyaran: 1e9, billion: 1e9, billions: 1e9,
  triliun: 1e12, triliunan: 1e12, trilyun: 1e12, trilyunan: 1e12, trillion: 1e12, trillions: 1e12,
};
/** Only a unit next to a word about money: "Rp M", "dalam jt". */
const SHORT_UNITS: Record<string, number> = { rb: 1e3, jt: 1e6, mlr: 1e9, m: 1e9, t: 1e12 };
const CURRENCY = new Set(['rp', 'rupiah', 'idr']);
const MARKERS = new Set(['dalam', 'dlm', 'satuan', 'in']);
const FILLERS = new Set(['nilai', 'angka', 'nominal', 'uang', 'x', '×', '*']);

interface Token {
  text: string;
  start: number;
  end: number;
}

const tokenise = (value: string): Token[] =>
  [...value.matchAll(/[a-z]+|\d[\d.,]*\d|\d|[×*%+=/]/gi)].map((match) => ({ text: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }));

/** "000", "1.000" and "1.000.000,00" as 1000, 1000 and 1000000; 1 for "1"; null for any other number. */
function numberFactor(token: string): number | null {
  if (token === '1') return 1;
  const digits = token.replace(/(?<=\d{3})[.,]00$/, '').replace(/[.,]/g, '');
  return /^1?(000)+$/.test(digits) ? 10 ** (digits.replace(/^1/, '').length) : null;
}

const wordFactor = (token: string) => LONG_UNITS[token] ?? SHORT_UNITS[token] ?? null;

function isPhraseToken(token: string): boolean {
  return CURRENCY.has(token) || MARKERS.has(token) || FILLERS.has(token) || wordFactor(token) !== null || numberFactor(token) !== null;
}

/** What a run of tokens says when read as a unit; null when it says nothing. */
function readPhrase(tokens: readonly Token[]): Phrase | null {
  const words = tokens.map((token) => token.text);
  if (words.length === 0 || !words.every(isPhraseToken)) return null;
  const about = words.some((word) => CURRENCY.has(word) || MARKERS.has(word));
  const long = words.some((word) => word in LONG_UNITS);
  const numbers = words.map(numberFactor).filter((value): value is number => value !== null);
  // "(M)" alone may mean anything, and a lone "1000" is a figure.
  if (words.some((word) => word in SHORT_UNITS) && !about) return null;
  if (!about && !long && !words.some((word) => ['x', '×', '*'].includes(word)) && !numbers.some((value) => value === 1e6 || words[0].startsWith('0'))) return null;
  const factor = words.reduce((product, word) => product * (wordFactor(word) ?? numberFactor(word) ?? 1), 1);
  if (factor === 1 && !words.some((word) => CURRENCY.has(word))) return null;
  return {
    start: tokens[0].start, end: tokens[tokens.length - 1].end, factor,
    currencyOnly: factor === 1 && !words.some((word) => MARKERS.has(word)),
  };
}

/** Quotes in "Rp'000" separate nothing. Same length, so positions stay valid. */
const plain = (value: string) => value.replace(/['’‘`´"“”]/g, ' ');

/** Before "miliar rupiah", these make it an amount: "sebelas miliar", "di atas satu juta", "dibulatkan ke ribuan". */
const PART_OF_AMOUNT = new Set([
  'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas', 'belas', 'puluh', 'seratus', 'ratus', 'seribu',
  'koma', 'setengah', 'atas', 'bawah', 'minimal', 'maksimal', 'minimum', 'maksimum', 'sebesar', 'senilai', 'lebih', 'kurang', 'hingga', 'sampai',
  'sekitar', 'terbilang', 'ke', 'per', 'bukan', 'tidak',
]);

/**
 * Whether words in a longer text say how it counts. "Terbilang sebelas miliar
 * rupiah", "di atas Rp 1 juta" and "Rp 1.000 per lembar" are amounts. A unit that
 * is applied is always reported, one that is overlooked is not: in doubt it counts.
 */
function isStatement(words: readonly string[], before: string | undefined, after: string | undefined): boolean {
  const scaled = words.some((word) => wordFactor(word) !== null);
  if (after === 'per' || before === 'bukan' || before === 'tidak') return false;
  if (MARKERS.has(words[0])) return scaled || words.some((word) => CURRENCY.has(word)) || after === undefined;
  const counted = before !== undefined && (PART_OF_AMOUNT.has(before) || (/^\d/.test(before) && !/^(?:19|20)\d{2}$/.test(before)));
  return !counted && scaled && words.length > 1 && !words.some((word) => /\d/.test(word));
}

function phrases(value: string): Phrase[] {
  const text = plain(value);
  const found: Phrase[] = [];
  for (const match of text.matchAll(/[([]([^()[\]]*)[)\]]/g)) {
    const phrase = readPhrase(tokenise(match[1]));
    if (phrase) found.push({ ...phrase, start: match.index, end: match.index + match[0].length });
  }
  const open = tokenise(text).filter((token) => !found.some((phrase) => token.start >= phrase.start && token.end <= phrase.end));
  const whole = readPhrase(open);
  if (whole) return [...found, whole];

  for (let index = 0; index < open.length; index += 1) {
    const { text: word } = open[index];
    if (!MARKERS.has(word) && !CURRENCY.has(word) && !(word in LONG_UNITS)) continue;
    let end = index;
    while (end < open.length && isPhraseToken(open[end].text)) end += 1;
    const run = open.slice(index, end);
    // "T.A." and "T. 2026" are years, not trillions.
    while (run.length > 0 && run[run.length - 1].text === 't' && open[end]?.text !== undefined && /^(?:a|\d)/.test(open[end].text)) run.pop();
    const phrase = isStatement(run.map((token) => token.text), open[index - 1]?.text, open[end]?.text) ? readPhrase(run) : null;
    if (phrase) found.push(phrase);
    index = Math.max(index, end - 1);
  }
  return found;
}

/** The unit the texts agree on. Two different ones cannot be guessed. */
export function findUnit(texts: readonly string[]): Unit | null {
  const found = texts.flatMap((value) =>
    phrases(value).filter((phrase) => !phrase.currencyOnly).map(({ factor }) => ({ label: value.slice(0, 80), factor })),
  );
  const other = found.find((unit) => unit.factor !== found[0].factor);
  if (other) throw new UploadParseError(`Satuan nominal tidak konsisten: "${found[0].label}" dan "${other.label}".`);
  return found[0] ?? null;
}

/** True for a heading that says "(Rp)" and no more. */
export const namesCurrencyOnly = (value: string) => {
  const found = phrases(value);
  return found.length > 0 && found.every((phrase) => phrase.currencyOnly);
};

/** "Nominal (Rp juta)" is the column "Nominal"; its unit is read separately. */
export function withoutUnit(value: string): string {
  return phrases(value)
    .sort((a, b) => b.start - a.start)
    .reduce((rest, { start, end }) => `${rest.slice(0, start)} ${rest.slice(end)}`, value)
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
