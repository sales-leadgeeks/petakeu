/** Fiscal periods are calendar months ("YYYY-MM") in Asia/Jakarta, whatever the server's own time zone. */

/** YYYY-MM. PostgreSQL has no year 0, and nobody has figures from before 1900. */
export const PERIOD_PATTERN = /^(?:19|2\d)\d{2}-(?:0[1-9]|1[0-2])$/;

const JAKARTA_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' });

/** "YYYY-MM-DD" of the moment in Jakarta. */
export function jakartaDate(now: Date = new Date()): string {
  return JAKARTA_DATE.format(now);
}

export function currentPeriod(now: Date = new Date()): string {
  return jakartaDate(now).slice(0, 7);
}

function monthIndex(period: string): number {
  const [year, month] = period.split('-').map(Number);
  return year * 12 + month - 1;
}

export function addMonths(period: string, offset: number): string {
  const index = monthIndex(period) + offset;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((((index % 12) + 12) % 12) + 1).padStart(2, '0')}`;
}

/** Number of months in the range, both ends included. */
export function monthCount(from: string, to: string): number {
  return monthIndex(to) - monthIndex(from) + 1;
}

export function listMonths(from: string, to: string): string[] {
  return Array.from({ length: Math.max(0, monthCount(from, to)) }, (_, index) => addMonths(from, index));
}

/** The range of equal length that ends right before this one. */
export function previousRange(range: { from: string; to: string }): { from: string; to: string } {
  const length = monthCount(range.from, range.to);
  return { from: addMonths(range.from, -length), to: addMonths(range.to, -length) };
}
