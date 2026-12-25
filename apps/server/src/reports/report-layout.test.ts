import { PassThrough } from 'node:stream';

import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';

import { readUploadFile } from '../services/upload-file';
import { COVER_SHEET, parseUploadSheets } from '../services/upload-layout';

import { writeExcelReport } from './report-excel';
import cases from './report-layout-cases.json';
import { layoutOfTemplate, layoutOfType } from './report-layout';

import type { ReportData, ReportPayment } from './report-data';
import type { ReportTemplate } from '../types/report-template';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const payment: ReportPayment = {
  period: '2026-01', regionCode: '3319', regionName: 'Kabupaten Kudus', provinceName: 'Jawa Tengah', revenueType: 'pkb', source: 'Setoran', gross: 100, share: 15, net: 85, target: null,
};
vi.mock('./report-data', async (original) => ({ ...(await original<object>()), iteratePayments: async function* () { yield payment; } }));

const region = {
  regionId: 'r1', regionCode: '3319', regionName: 'Kabupaten Kudus', provinceId: 'p1', provinceName: 'Jawa Tengah', actual: 100, gross: 100, share: 15, net: 85,
  target: null, targetedGross: null, previousActual: null, reportedMonths: 1, averageMonthly: 100, achievementPercentage: null, growthPercentage: null, variance: null, surplus: null, deficit: null,
};
const data: ReportData = {
  query: { from: '2026-01', to: '2026-01', amountBasis: 'gross', rankingCriterion: 'total' },
  regions: [region], totals: { gross: 100, share: 15, net: 85, target: null, achievementPercentage: null }, ranking: [{ ...region, rank: 1, rankingValue: 100 }], unranked: 0,
  months: [{ period: '2026-01', gross: 100, share: 15, net: 85, target: null, reported: 1, expected: 1 }], missing: [], expected: 1,
};
const branding: ReportTemplate['branding'] = {
  documentTitle: 'Laporan Triwulan', instansiName: 'BPKAD Provinsi Jawa Tengah', address: 'Jl. Taman Menteri Supeno No. 2\nSemarang', logo: PNG, footer: 'Dokumen resmi', city: 'Semarang',
  pejabatJabatan: 'Kepala Badan', pejabatName: 'Siti Aminah', pejabatNIP: '198001012005012001', includeAnnexes: true,
};
const template: Pick<ReportTemplate, 'layout' | 'branding'> = {
  layout: [
    { id: 'a', type: 'top-10-rank', title: 'Siapa: 10/10 [teratas]' }, { id: 'b', type: 'custom-text', title: 'Catatan', text: 'Baris satu\n=1+1' },
    { id: 'c', type: 'custom-text', title: 'Catatan', text: '' }, { id: 'd', type: 'heatmap-snapshot', title: 'Peta' },
  ],
  branding,
};

async function workbookOf(layout = layoutOfTemplate(template, new Date('2026-12-31T18:00:00Z'))): Promise<Buffer> {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  await writeExcelReport(data, layout, stream);
  return Buffer.concat(chunks);
}

describe('the layout of a template', () => {
  // The web app shows its preview by the same rules, and checks itself against the same cases.
  it.each(cases)('$name', ({ template: input, today, layout }) => {
    expect(layoutOfTemplate(input as unknown as ReportTemplate, new Date(today))).toEqual(layout);
  });
});

describe('an Excel file with a template', () => {
  it('starts with letterhead, logo, contents and signature, and keeps the order of the sections', async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await workbookOf()) as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([COVER_SHEET, 'Siapa 10 10 teratas', 'Catatan', 'Catatan (2)', 'Lampiran 1 Rincian Wilayah', 'Lampiran 2 Belum Lapor', 'Data Impor']);
    const cover = workbook.getWorksheet(COVER_SHEET)!;
    const text = JSON.stringify(cover.getSheetValues());
    // Already the next year in Jakarta.
    for (const part of ['BPKAD Provinsi Jawa Tengah', 'Semarang', 'Laporan Triwulan', 'Januari 2026', 'Semarang, 1 Januari 2027', 'Kepala Badan', 'Siti Aminah', 'NIP 198001012005012001', 'Dokumen resmi']) expect(text).toContain(part);
    expect(cover.getImages()).toHaveLength(1);
    expect(workbook.getImage(Number(cover.getImages()[0].imageId)).extension).toBe('png');
    // Free text is text, never a formula.
    expect(workbook.getWorksheet('Catatan')!.getCell('A3').value).toBe('=1+1');
  });

  it('can be uploaded again: whatever the sheets are called, only the data sheet counts', async () => {
    const plain = { ...branding, instansiName: '', address: '', logo: '', footer: '', pejabatName: '', pejabatJabatan: '' };
    for (const layout of [layoutOfTemplate(template), layoutOfTemplate({ ...template, branding: plain }), layoutOfType('full')]) {
      const rows = parseUploadSheets(await readUploadFile(await workbookOf(layout)), (name) => name.includes('Kudus'));
      expect(rows).toHaveLength(1);
      expect(rows[0].notices ?? []).toEqual([]);
    }
  });

  it('has no cover without letterhead and signature', async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await workbookOf({ title: 'x', letterhead: null, signature: null, footer: '', sections: [{ kind: 'summary', title: 'Ringkasan' }] })) as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Ringkasan', 'Data Impor']);
  });
});
