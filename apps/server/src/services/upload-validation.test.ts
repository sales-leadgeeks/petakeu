import { describe, expect, it } from 'vitest';

import { RegionDirectory } from './region-directory';
import {
  normalizeAlias,
  parseCurrency,
  parseSheetRows,
  paymentKey,
  validateUploadRow,
  type ParsedUploadRow,
  type UploadValidationContext,
} from './upload-validation';

const context = (overrides: Partial<UploadValidationContext> = {}): UploadValidationContext => ({
  directory: new RegionDirectory([
    { id: 'p1', code: '33', kemendagriCode: '33', name: 'Jawa Tengah', level: 1, parentId: null },
    { id: 'p2', code: '35', kemendagriCode: '35', name: 'Jawa Timur', level: 1, parentId: null },
    { id: 'r1', code: '3301', kemendagriCode: '33.01', name: 'Kabupaten Cilacap', level: 2, parentId: 'p1' },
    { id: 'r2', code: '3302', kemendagriCode: '33.02', name: 'Kabupaten Banyumas', level: 2, parentId: 'p1' },
  ]),
  lockedPeriods: new Set(),
  existingPayments: new Set(),
  ...overrides,
});

const uploadRow = (overrides: Partial<ParsedUploadRow> = {}): ParsedUploadRow => ({
  rowNumber: 2,
  rawValues: {},
  provinceRaw: '',
  regionRaw: '',
  codeBpsRaw: '3301',
  sourceRaw: 'PAD',
  periodRaw: '2026-01',
  grossRaw: '1000000',
  shareRaw: '',
  netRaw: '',
  targetRaw: '',
  ...overrides,
});
const codes = (row: ParsedUploadRow, ctx = context()) => validateUploadRow(ctx, row).findings.map((finding) => finding.code);

describe('upload validation', () => {
  it('normalizes Indonesian aliases and common currency formats', () => {
    expect(normalizeAlias('KAL-Barat')).toBe('kalbarat');
    expect(parseCurrency('Rp 1.234.567')).toBe(1_234_567);
    expect(parseCurrency('1.234,50')).toBe(1_234.5);
    expect(parseCurrency('1,234.50')).toBe(1_234.5);
  });

  it('strips presentation rows and maps the official workbook headers', () => {
    const parsed = parseSheetRows([
      ['kode_bps', 'provinsi', 'nama_wilayah', 'periode', 'gross_setoran', 'sumber'],
      ['Prop. Jawa Tengah', '', '', '', '', ''],
      ['3301', 'Jawa Tengah', 'Kabupaten Cilacap', '2026-01', '100', 'PAD'],
      ['Jumlah', '', '', '', '', ''],
    ]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ codeBpsRaw: '3301', periodRaw: '2026-01', grossRaw: '100' });
  });

  it('keeps a missing gross value as a warning instead of a blocking error', async () => {
    const row: ParsedUploadRow = {
      rowNumber: 2,
      rawValues: {},
      provinceRaw: '',
      regionRaw: '',
      codeBpsRaw: '3301',
      sourceRaw: 'PAD',
      periodRaw: '2026-01',
      grossRaw: '',
      shareRaw: '',
      netRaw: '',
      targetRaw: '',
    };
    const result = validateUploadRow(context(), row);
    expect(result.grossAmount).toBeNull();
    expect(result.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'missing_amount', severity: 'warning' }),
    ]));
    expect(result.findings.some((finding) => finding.severity === 'error')).toBe(false);
  });

  it('flags share and net calculation mismatches as warnings', async () => {
    const row: ParsedUploadRow = {
      rowNumber: 2,
      rawValues: {},
      provinceRaw: '',
      regionRaw: '',
      codeBpsRaw: '3301',
      sourceRaw: 'PAD',
      periodRaw: '2026-01',
      grossRaw: '100000',
      shareRaw: '1000',
      netRaw: '98000',
      targetRaw: '',
    };
    const result = validateUploadRow(context(), row);
    expect(result.findings.map((finding) => finding.code)).toEqual(expect.arrayContaining([
      'share_calculation_mismatch',
      'net_calculation_mismatch',
    ]));
  });

  it('accepts a clean row', () => {
    expect(validateUploadRow(context(), uploadRow({ regionRaw: 'KAB. CILACAP', provinceRaw: 'jawa tengah' }))).toMatchObject({
      regionId: 'r1',
      regionName: 'Kabupaten Cilacap',
      provinceRegionId: 'p1',
      findings: [],
    });
  });

  it('blocks a row whose code and name point to different regions', () => {
    const result = validateUploadRow(context(), uploadRow({ codeBpsRaw: '3302', regionRaw: 'Cilacap' }));
    expect(result.findings).toEqual([
      expect.objectContaining({ code: 'code_name_mismatch', severity: 'error', message: expect.stringContaining('Kabupaten Banyumas') }),
    ]);
  });

  it('blocks province rows, unknown regions and a wrong province', () => {
    expect(codes(uploadRow({ codeBpsRaw: '33' }))).toContain('province_level_row');
    expect(codes(uploadRow({ codeBpsRaw: '', provinceRaw: 'Jawa Tengah' }))).toContain('province_level_row');
    expect(codes(uploadRow({ codeBpsRaw: '9999' }))).toContain('unknown_region');
    expect(codes(uploadRow({ provinceRaw: 'Atlantis' }))).toContain('unknown_province');
    expect(codes(uploadRow({ provinceRaw: 'Jawa Timur' }))).toContain('province_region_mismatch');
  });

  it('flags locked periods and payments that would be overwritten', () => {
    expect(codes(uploadRow(), context({ lockedPeriods: new Set(['2026-01']) }))).toEqual(['locked_period']);
    expect(codes(uploadRow(), context({ existingPayments: new Set([paymentKey('r1', '2026-01', 'PAD')]) }))).toEqual(['duplicate_overwrite']);
  });
});
