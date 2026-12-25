import { describe, expect, it } from 'vitest';

import { nextRun, reportedPeriod, type ScheduleTime } from './report-schedule-time';

const weekly = (day: number, time = '07:30', timezone: ScheduleTime['timezone'] = 'Asia/Jakarta'): ScheduleTime => ({ cadence: 'weekly', day, time, timezone });
const monthly = (day: number, time = '07:30', timezone: ScheduleTime['timezone'] = 'Asia/Jakarta'): ScheduleTime => ({ cadence: 'monthly', day, time, timezone });

describe('nextRun', () => {
  it.each([
    // 2026-12-25 is a Friday. 07:30 WIB is 00:30 UTC.
    [weekly(5), '2026-12-25T00:29:00Z', '2026-12-25T00:30:00Z'],
    [weekly(5), '2026-12-25T00:30:00Z', '2027-01-01T00:30:00Z'],
    [weekly(1), '2026-12-25T00:30:00Z', '2026-12-28T00:30:00Z'],
    [weekly(7), '2026-12-25T00:30:00Z', '2026-12-27T00:30:00Z'],
    // Early in the east it is still yesterday in UTC.
    [weekly(5, '06:00', 'Asia/Jayapura'), '2026-12-24T20:59:00Z', '2026-12-24T21:00:00Z'],
    [weekly(5, '06:00', 'Asia/Makassar'), '2026-12-24T20:59:00Z', '2026-12-24T22:00:00Z'],
    [monthly(1), '2026-12-25T00:00:00Z', '2027-01-01T00:30:00Z'],
    [monthly(31), '2026-12-31T00:30:00Z', '2027-01-31T00:30:00Z'],
    // The last day stands in where there is no 31st.
    [monthly(31), '2027-01-31T00:30:00Z', '2027-02-28T00:30:00Z'],
    [monthly(30), '2028-02-01T00:00:00Z', '2028-02-29T00:30:00Z'],
    [monthly(31), '2027-04-30T00:30:00Z', '2027-05-31T00:30:00Z'],
  ])('%o after %s is %s', (schedule, after, expected) => {
    expect(nextRun(schedule, new Date(after)).toISOString()).toBe(expected.replace('Z', '.000Z'));
  });
});

describe('reportedPeriod', () => {
  it.each([
    ['monthly', '2027-01-01T00:30:00Z', '2026-12'],
    ['monthly', '2026-12-31T00:30:00Z', '2026-11'],
    ['weekly', '2026-12-25T00:30:00Z', '2026-12'],
    // On the first of a month there is nothing yet of the new one.
    ['weekly', '2027-01-01T00:30:00Z', '2026-12'],
    ['weekly', '2027-01-02T00:30:00Z', '2027-01'],
    // 1 January in Jakarta, still 31 December in UTC.
    ['monthly', '2026-12-31T18:00:00Z', '2026-12'],
  ] as const)('%s at %s is about %s', (cadence, runAt, expected) => {
    expect(reportedPeriod({ cadence, timezone: 'Asia/Jakarta' }, new Date(runAt))).toBe(expected);
  });
});
