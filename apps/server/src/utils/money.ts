/**
 * Exact rupiah arithmetic. PostgreSQL returns NUMERIC as text, so amounts can be
 * added as whole sen without ever passing through floating point; only the
 * finished total becomes a number (exact up to about Rp 90 trillion).
 */
export type DbAmount = string | number | null | undefined;

const AMOUNT = /^(-?)(\d+)(?:\.(\d+))?$/;

export function toSen(value: DbAmount): bigint | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'number' ? value.toFixed(2) : value.trim();
  const match = AMOUNT.exec(text);
  if (!match) throw new Error(`Not an amount: ${String(value)}`);
  const [, sign, whole, fraction = ''] = match;
  const digits = `${fraction}000`;
  let sen = BigInt(whole) * 100n + BigInt(digits.slice(0, 2));
  if (digits[2] >= '5') sen += 1n;
  return sign ? -sen : sen;
}

export function fromSen(sen: bigint | null): number | null {
  if (sen === null) return null;
  const negative = sen < 0n;
  const abs = negative ? -sen : sen;
  const value = Number(`${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`);
  return negative ? -value : value;
}

/** Sum of the reported amounts; null when none was reported (which is not zero). */
export function sumAmounts(values: Iterable<DbAmount>): number | null {
  let total: bigint | null = null;
  for (const value of values) {
    const sen = toSen(value);
    if (sen !== null) total = (total ?? 0n) + sen;
  }
  return fromSen(total);
}

/** `left - right`; null when either is missing. */
export function subtractAmounts(left: DbAmount, right: DbAmount): number | null {
  const [a, b] = [toSen(left), toSen(right)];
  return a === null || b === null ? null : fromSen(a - b);
}

export function toAmount(value: DbAmount): number | null {
  return fromSen(toSen(value));
}

/** `value / base` in percent with two decimals; null when either is missing or the base is zero. */
export function percentOf(value: number | null, base: number | null): number | null {
  if (value === null || base === null || base === 0) return null;
  return Number(((value / base) * 100).toFixed(2));
}

export function percentChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(2));
}
