import ExcelJS from 'exceljs';

import { CANONICAL_SHEET } from '../services/upload-layout';
import { waitForZipInput } from '../utils/xlsx-stream';

import { iteratePayments, type ReportData } from './report-data';
import {
  BASIS_LABELS,
  CRITERION_LABELS,
  NOT_REPORTED,
  NO_TARGET,
  SCOPE_NOTE,
  SECTION_TITLES,
  isPercentCriterion,
  rangeLabel,
  type ReportSection,
} from './report-sections';

import type { Writable } from 'node:stream';

const RUPIAH = '#,##0.00;[Red]-#,##0.00';
const PERCENT = '0.00"%"';
const HEADER_FILL = 'FF047857';

interface ColumnSpec {
  header: string;
  width: number;
  numFmt?: string;
}

type Cell = string | number | null;

function openSheet(workbook: ExcelJS.stream.xlsx.WorkbookWriter, name: string, columns: ColumnSpec[]): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map((column) => ({ width: column.width, style: column.numFmt ? { numFmt: column.numFmt } : {} }));
  const header = sheet.addRow(columns.map((column) => column.header));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  header.commit();
  return sheet;
}

function writeRow(sheet: ExcelJS.Worksheet, cells: Cell[], bold = false): void {
  const row = sheet.addRow(cells);
  if (bold) row.font = { bold: true };
  row.commit();
}

const money = (header: string): ColumnSpec => ({ header, width: 24, numFmt: RUPIAH });
const percent = (header: string): ColumnSpec => ({ header, width: 14, numFmt: PERCENT });
const label = (header: string, width = 34): ColumnSpec => ({ header, width });

const SECTION_WRITERS: Record<ReportSection, (workbook: ExcelJS.stream.xlsx.WorkbookWriter, data: ReportData) => void> = {
  summary(workbook, data) {
    const sheet = openSheet(workbook, SECTION_TITLES.summary, [label('Indikator', 38), money('Nilai')]);
    const { query, totals } = data;
    const reported = data.expected - data.missing.length;
    const rows: Array<[string, Cell]> = [
      ['Periode', rangeLabel(query.from, query.to)],
      ['Basis nominal', BASIS_LABELS[query.amountBasis]],
      ['Kriteria peringkat', CRITERION_LABELS[query.rankingCriterion]],
      ['Total bruto (Rp)', totals.gross ?? NOT_REPORTED],
      ['Bagian provinsi (Rp)', totals.share ?? NOT_REPORTED],
      ['Total netto (Rp)', totals.net ?? NOT_REPORTED],
      ['Total target (Rp)', totals.target ?? NO_TARGET],
      ['Capaian wilayah bertarget (%)', totals.achievementPercentage ?? '–'],
      ...(query.scope ? [['Cakupan', SCOPE_NOTE] as [string, Cell]] : []),
      ['Jumlah kabupaten/kota', data.regions.length],
      ['Laporan diterima (wilayah-bulan)', reported],
      ['Belum lapor (wilayah-bulan)', data.missing.length],
    ];
    for (const row of rows) writeRow(sheet, row);
    sheet.commit();
  },

  regions(workbook, data) {
    const sheet = openSheet(workbook, SECTION_TITLES.regions, [
      label('Kode BPS', 12), label('Wilayah'), label('Provinsi', 28), money('Bruto (Rp)'), money('Bagian Provinsi (Rp)'), money('Netto (Rp)'),
      label('Bulan Lapor', 14),
    ]);
    for (const region of data.regions) {
      writeRow(sheet, [
        region.regionCode, region.regionName, region.provinceName,
        region.gross ?? NOT_REPORTED, region.share ?? NOT_REPORTED, region.net ?? NOT_REPORTED, region.reportedMonths,
      ]);
    }
    writeRow(sheet, ['', 'TOTAL', '', data.totals.gross, data.totals.share, data.totals.net, ''], true);
    sheet.commit();
  },

  ranking(workbook, data) {
    const { rankingCriterion, amountBasis } = data.query;
    const sheet = openSheet(workbook, SECTION_TITLES.ranking, [
      label('Peringkat', 12), label('Wilayah'), label('Provinsi', 28),
      isPercentCriterion(rankingCriterion) ? percent(`${CRITERION_LABELS[rankingCriterion]} (%)`) : money(`${CRITERION_LABELS[rankingCriterion]} (Rp)`),
      money(`${BASIS_LABELS[amountBasis]} (Rp)`), money('Periode Sebelumnya (Rp)'), percent('Pertumbuhan (%)'),
    ]);
    for (const region of data.ranking) {
      writeRow(sheet, [
        region.rank, region.regionName, region.provinceName, region.rankingValue, region.actual,
        region.previousActual ?? NOT_REPORTED, region.growthPercentage ?? '–',
      ]);
    }
    if (data.unranked > 0) writeRow(sheet, [`${data.unranked} wilayah tidak diperingkat karena datanya belum tersedia`]);
    sheet.commit();
  },

  monthly(workbook, data) {
    const sheet = openSheet(workbook, SECTION_TITLES.monthly, [
      label('Periode', 14), money('Bruto (Rp)'), money('Bagian Provinsi (Rp)'), money('Netto (Rp)'), money('Target (Rp)'),
      label('Sudah Lapor', 14), label('Wajib Lapor', 14),
    ]);
    for (const month of data.months) {
      writeRow(sheet, [
        month.period, month.gross ?? NOT_REPORTED, month.share ?? NOT_REPORTED, month.net ?? NOT_REPORTED, month.target ?? NO_TARGET,
        month.reported, month.expected,
      ]);
    }
    sheet.commit();
  },

  targets(workbook, data) {
    const sheet = openSheet(workbook, SECTION_TITLES.targets, [
      label('Kode BPS', 12), label('Wilayah'), money('Realisasi Bruto (Rp)'), money('Target (Rp)'), percent('Capaian (%)'), money('Selisih (Rp)'),
    ]);
    for (const region of data.regions) {
      writeRow(sheet, [
        region.regionCode, region.regionName, region.targetedGross ?? NOT_REPORTED, region.target ?? NO_TARGET,
        region.achievementPercentage ?? '–', region.variance ?? '–',
      ]);
    }
    sheet.commit();
  },

  missing(workbook, data) {
    const sheet = openSheet(workbook, SECTION_TITLES.missing, [label('Periode', 14), label('Kode BPS', 12), label('Wilayah'), label('Provinsi', 28)]);
    for (const report of data.missing) writeRow(sheet, [report.period, report.regionCode, report.regionName, report.provinceName]);
    sheet.commit();
  },
};

/** Streams the workbook. Its last sheet can be uploaded again as is. */
export async function writeExcelReport(data: ReportData, sections: readonly ReportSection[], stream: Writable): Promise<void> {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true, useSharedStrings: false });
  for (const section of sections) SECTION_WRITERS[section](workbook, data);

  const sheet = workbook.addWorksheet(CANONICAL_SHEET);
  writeRow(sheet, ['period', 'region_code', 'region_name', 'province_name', 'revenue_type', 'source', 'gross_amount', 'share_amount', 'net_amount', 'target_amount'], true);
  const failed = new Promise<never>((_resolve, reject) => stream.once('error', reject));
  failed.catch(() => undefined);
  let written = 0;
  for await (const payment of iteratePayments(data.query)) {
    writeRow(sheet, [
      payment.period, payment.regionCode, payment.regionName, payment.provinceName, payment.revenueType, payment.source,
      payment.gross, payment.share, payment.net, payment.target,
    ]);
    written += 1;
    if (written % 1_000 === 0) await waitForZipInput(sheet, failed);
  }
  sheet.commit();
  await workbook.commit();
}
