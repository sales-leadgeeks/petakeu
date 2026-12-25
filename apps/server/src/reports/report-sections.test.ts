import { describe, expect, it } from 'vitest';

import { withoutToken } from '../services/visual-report';

import { sheetName } from './report-excel';
import { groupMissing } from './report-sections';

const missing = (regionCode: string, provinceName: string, ...periods: string[]) => periods.map((period) => ({ regionCode, regionName: `Kabupaten ${regionCode}`, provinceName, period }));

describe('groupMissing', () => {
  it('names the months of each region in spans, also across a year', () => {
    const rows = [...missing('5101', 'Bali', '2026-01', '2025-11', '2025-12'), ...missing('3319', 'Jawa Tengah', '2026-01', '2026-02', '2026-03', '2026-05'), ...missing('1101', 'Aceh', '2026-08')];
    // The order of the database is by month.
    expect(groupMissing(rows.sort((a, b) => a.period.localeCompare(b.period)))).toEqual([
      { regionName: 'Kabupaten 1101', provinceName: 'Aceh', spans: ['Agu 2026'], count: 1 },
      { regionName: 'Kabupaten 5101', provinceName: 'Bali', spans: ['Nov 2025–Jan 2026'], count: 3 },
      { regionName: 'Kabupaten 3319', provinceName: 'Jawa Tengah', spans: ['Jan–Mar 2026', 'Mei 2026'], count: 4 },
    ]);
  });
});

describe('sheetName', () => {
  it('makes names that Excel opens', () => {
    const taken = new Set<string>();
    const names = ["Penerimaan daerah kota 'Kudus' lama", 'A', 'A\u0001', 'Rekap [2026]: a/b?', "''", 'a'].map((title) => sheetName(title, taken));
    expect(names).toEqual(["Penerimaan daerah kota 'Kudus", 'A', 'A (2)', 'Rekap 2026 a b', 'Bagian', 'a (3)']);
    for (const name of names) expect(name).toMatch(/^[^'\u0000-\u001f[\]:*?/\\][^\u0000-\u001f[\]:*?/\\]{0,29}[^'\s]$|^[^']$/); // eslint-disable-line no-control-regex
  });
});

describe('withoutToken', () => {
  it('keeps the print token out of what is logged', () => {
    const error = withoutToken(new Error('page.goto: net::ERR_FAILED at http://petakeu-web:8081/print/report#eyJhbGciOiJ.IUzI1-NiJ9.abc_1\nCall log'));
    expect(error.message).toBe('page.goto: net::ERR_FAILED at http://petakeu-web:8081/print/report#…\nCall log');
    expect(error.stack).not.toContain('eyJ');
  });
});
