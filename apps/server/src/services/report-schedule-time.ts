/** When a schedule runs next, and which month it reports on. Indonesia has no daylight saving time, so its zones are fixed offsets. */

export const TIMEZONES = { 'Asia/Jakarta': 7, 'Asia/Makassar': 8, 'Asia/Jayapura': 9 } as const;
export type ScheduleTimezone = keyof typeof TIMEZONES;

export interface ScheduleTime {
  cadence: 'weekly' | 'monthly';
  /** Weekly: 1 is Monday. Monthly: day of the month. */
  day: number;
  /** HH:MM */
  time: string;
  timezone: ScheduleTimezone;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The clock on the wall there, held in the UTC fields of a date. */
const wallClock = (instant: Date, timezone: ScheduleTimezone) => new Date(instant.getTime() + TIMEZONES[timezone] * HOUR);

/** The first moment after `after` that the schedule names. The 31st means the last day in shorter months. */
export function nextRun({ cadence, day, time, timezone }: ScheduleTime, after: Date): Date {
  const [hours, minutes] = time.split(':').map(Number);
  const start = wallClock(after, timezone);
  for (let ahead = 0; ahead <= 62; ahead += 1) {
    const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + ahead, hours, minutes));
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    const matches = cadence === 'weekly' ? (date.getUTCDay() || 7) === day : date.getUTCDate() === Math.min(day, lastDay);
    const instant = new Date(date.getTime() - TIMEZONES[timezone] * HOUR);
    if (matches && instant > after) return instant;
  }
  throw new Error('No next run found');
}

/** `runAt` is when the run was due, which a late start does not change. Monthly: the month before. Weekly: the month so far, which on the 1st is still the one that just ended. */
export function reportedPeriod({ cadence, timezone }: Pick<ScheduleTime, 'cadence' | 'timezone'>, runAt: Date): string {
  const local = wallClock(runAt, timezone);
  const within = cadence === 'monthly' ? new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 0)) : new Date(local.getTime() - DAY);
  return `${within.getUTCFullYear()}-${String(within.getUTCMonth() + 1).padStart(2, '0')}`;
}
