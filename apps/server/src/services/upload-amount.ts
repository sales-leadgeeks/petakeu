/** What a cell reads as when its number cannot be trusted; validation explains each of them. */
export const MERGED_AMOUNT = '#GABUNGAN!';
export const UNCALCULATED_FORMULA = '#HITUNG!';
export const AMBIGUOUS_AMOUNT = '#AMBIGU!';

/** Empty, or one of the dashes people type for "nothing here". */
export function isBlankAmount(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === 'string' && /^[-–—\s\u00a0]*$/.test(value);
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Reads an amount the way it is written in Indonesia: "." groups thousands and
 * "," starts the decimals. A cell that already holds a number is taken as is.
 * Null when the text is not an amount.
 */
export function parseCurrency(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? round(value) : null;
  const parsed = parseText(value);
  return parsed === null || parsed === AMBIGUOUS_AMOUNT ? null : round(parsed);
}

export interface AmountFormat {
  /** What the file multiplies by: 1000 for "dalam ribuan rupiah". */
  factor?: number;
  /** The decimal sign, when the file as a whole gives it away. */
  decimal?: '.' | ',';
}

/**
 * An amount from a file, in whole rupiah. Text that is no amount is returned
 * unchanged, and AMBIGUOUS_AMOUNT when "1,234" could be 1234 or 1.234.
 */
export function readAmount(value: unknown, format: AmountFormat = {}): unknown {
  const parsed = typeof value === 'number' ? value : parseText(value, format);
  if (parsed === null) return value;
  return parsed === AMBIGUOUS_AMOUNT ? parsed : round(parsed * (format.factor ?? 1));
}

function parseText(value: unknown, { factor, decimal }: AmountFormat = {}): number | typeof AMBIGUOUS_AMOUNT | null {
  if (typeof value !== 'string') return null;
  let raw = value.trim().replace(/^(-?)\s*(?:rp|idr)\.?\s*/i, '$1').replace(/[\s\u00a0]/g, '');
  raw = raw.replace(/[,.][-–—]+$/, ''); // "Rp 1.500.000,-"
  if (/^\(.*\)$/.test(raw)) raw = `-${raw.slice(1, -1)}`;
  if (!/^[+-]?\d[\d.,]*$/.test(raw)) return null;

  const separators = raw.replace(/[^.,]/g, '');
  const last = separators.slice(-1);
  if (separators.includes('.') && separators.includes(',')) {
    const other = last === ',' ? '.' : ',';
    // The decimal separator occurs once and last; the rest must be proper groups.
    if (separators.split(last).length !== 2) return null;
    const [whole, decimals] = raw.split(last);
    if (!new RegExp(`^[+-]?\\d{1,3}(\\${other}\\d{3})+$`).test(whole) || !/^\d*$/.test(decimals)) return null;
    raw = `${whole.split(other).join('')}.${decimals}`;
  } else if (separators) {
    // No thousand starts with a zero: "0,125" is an eighth.
    if (new RegExp(`^[+-]?[1-9]\\d{0,2}(\\${last}\\d{3})+$`).test(raw)) {
      const readings = separators.length > 1 ? 'thousands' : singleGroup(last as '.' | ',', decimal, factor);
      if (readings === 'ambiguous') return AMBIGUOUS_AMOUNT;
      raw = readings === 'thousands' ? raw.split(last).join('') : raw.replace(last, '.');
    } else if (separators.length === 1) raw = raw.replace(last, '.');
    else return null; // "1.23.45" is a typing error, not an amount.
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** "1.234" or "1,234": one separator with three digits behind it. Rupiah have no thousandths, but "1,234 miliar" does exist. */
function singleGroup(separator: '.' | ',', decimal: '.' | ',' | undefined, factor = 1): 'thousands' | 'decimals' | 'ambiguous' {
  if (decimal && separator !== decimal) return 'thousands';
  if (decimal) return factor > 1 ? 'decimals' : 'ambiguous';
  return separator === ',' && factor > 1 ? 'ambiguous' : 'thousands';
}
