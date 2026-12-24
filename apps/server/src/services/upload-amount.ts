/** What a cell reads as when its number cannot be trusted; validation explains each of them. */
export const MERGED_AMOUNT = '#GABUNGAN!';
export const UNCALCULATED_FORMULA = '#HITUNG!';

/** Empty, or one of the dashes people type for "nothing here". */
export function isBlankAmount(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === 'string' && /^[-–—\s\u00a0]*$/.test(value);
}

/**
 * Reads an amount the way it is written in Indonesia: "." groups thousands and
 * "," starts the decimals. A cell that already holds a number is taken as is.
 * Null when the text is not an amount.
 */
export function parseCurrency(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  const parsed = parseText(value);
  return parsed === null ? null : Math.round(parsed * 100) / 100;
}

/** Amounts of a file that counts in thousands, millions, … as whole rupiah. Text that is no amount is returned unchanged. */
export function scaleAmount(value: unknown, factor: number): unknown {
  const parsed = typeof value === 'number' ? value : parseText(value);
  return parsed === null ? value : Math.round(parsed * factor * 100) / 100;
}

function parseText(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  let raw = value.trim().replace(/^(-?)\s*(?:rp|idr)\.?\s*/i, '$1').replace(/[\s\u00a0]/g, '');
  raw = raw.replace(/[,.][-–—]+$/, ''); // "Rp 1.500.000,-"
  if (/^\(.*\)$/.test(raw)) raw = `-${raw.slice(1, -1)}`;
  if (!/^[+-]?\d[\d.,]*$/.test(raw)) return null;

  const separators = raw.replace(/[^.,]/g, '');
  const last = separators.slice(-1);
  const groupsOfThree = (separator: string) => new RegExp(`^[+-]?\\d{1,3}(\\${separator}\\d{3})+$`).test(raw);
  if (separators.includes('.') && separators.includes(',')) {
    const other = last === ',' ? '.' : ',';
    // The decimal separator occurs once and last; the rest must be proper groups.
    if (separators.split(last).length !== 2) return null;
    const [whole, decimals] = raw.split(last);
    if (!new RegExp(`^[+-]?\\d{1,3}(\\${other}\\d{3})+$`).test(whole) || !/^\d*$/.test(decimals)) return null;
    raw = `${whole.split(other).join('')}.${decimals}`;
  } else if (separators) {
    if (groupsOfThree(last)) raw = raw.split(last).join('');
    else if (separators.length === 1) raw = raw.replace(last, '.');
    else return null; // "1.23.45" is a typing error, not an amount.
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}
