import ExcelJS from 'exceljs';

import { CANONICAL_SHEET, COVER_CONTENTS, COVER_SHEET } from '../services/upload-layout';
import { waitForZipInput } from '../utils/xlsx-stream';

import { iteratePayments, type ReportData } from './report-data';
import { addDrawing } from './excel-drawing';
import { readLogo } from './report-logo';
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

import type { LayoutSection, ReportLayout } from './report-layout';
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

type Workbook = ExcelJS.stream.xlsx.WorkbookWriter;

/** Every section on a sheet of its own, except the map, which Excel cannot show. */
const SECTION_WRITERS: Record<Exclude<ReportSection, 'map'>, (workbook: Workbook, data: ReportData, name: string, section: LayoutSection) => void> = {
  text(workbook, _data, name, { title, text = '' }) {
    const sheet = workbook.addWorksheet(name);
    sheet.columns = [{ width: 100, style: { alignment: { wrapText: true, vertical: 'top' } } }];
    writeRow(sheet, [title], true);
    for (const line of text.split(/\r?\n/)) writeRow(sheet, [line]);
    sheet.commit();
  },

  summary(workbook, data, name) {
    const sheet = openSheet(workbook, name, [label('Indikator', 38), money('Nilai')]);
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

  regions(workbook, data, name) {
    const sheet = openSheet(workbook, name, [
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

  ranking(workbook, data, name) {
    const { rankingCriterion, amountBasis } = data.query;
    const sheet = openSheet(workbook, name, [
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

  monthly(workbook, data, name) {
    const sheet = openSheet(workbook, name, [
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

  targets(workbook, data, name) {
    const sheet = openSheet(workbook, name, [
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

  missing(workbook, data, name) {
    const sheet = openSheet(workbook, name, [label('Periode', 14), label('Kode BPS', 12), label('Wilayah'), label('Provinsi', 28)]);
    for (const report of data.missing) writeRow(sheet, [report.period, report.regionCode, report.regionName, report.provinceName]);
    sheet.commit();
  },
};

/** A name that Excel accepts and that no other sheet has. */
export function sheetName(title: string, taken: Set<string>): string {
  const trimmed = (text: string) => text.replace(/^['\s]+|['\s]+$/g, '');
  // eslint-disable-next-line no-control-regex
  const base = trimmed(title.replace(/[\u0000-\u001f\u007f[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ')) || 'Bagian';
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '' : ` (${n})`;
    const name = `${trimmed(base.slice(0, 31 - suffix.length))}${suffix}`;
    if (taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    return name;
  }
}

/** The first sheet, for reports on official paper: letterhead, title, contents and signature. */
function writeCover(workbook: Workbook, { query }: ReportData, layout: ReportLayout, names: readonly string[]): void {
  const sheet = workbook.addWorksheet(COVER_SHEET, { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = [{ width: 18 }, { width: 34 }, { width: 46 }];
  const line = (cells: Cell[], font?: Partial<ExcelJS.Font>, height?: number) => {
    const row = sheet.addRow(cells);
    if (font) row.font = font;
    if (height) row.height = height;
    row.alignment = { wrapText: height !== undefined, vertical: 'top' };
    row.commit();
  };
  const { letterhead, signature } = layout;
  if (letterhead) {
    const logo = readLogo(letterhead.logo);
    if (logo) {
      const scale = 80 / Math.max(logo.width, logo.height);
      addDrawing(workbook, sheet, { buffer: logo.bytes, extension: logo.extension, width: Math.round(logo.width * scale), height: Math.round(logo.height * scale) });
    }
    line([null, letterhead.organization], { bold: true, size: 14 });
    // The logo stands beside these lines.
    const address = letterhead.address.split(/\r?\n/).filter(Boolean);
    for (let n = 0; n < Math.max(logo ? 4 : 0, address.length); n += 1) line([null, address[n] ?? null]);
    line([]);
  }
  line([layout.title], { bold: true, size: 16 });
  line(['Periode', rangeLabel(query.from, query.to)]);
  line(['Basis nominal', BASIS_LABELS[query.amountBasis]]);
  if (query.scope) line(['Cakupan', SCOPE_NOTE]);
  line([]);
  line([COVER_CONTENTS, 'Lembar'], { bold: true });
  names.forEach((name, index) => line([index + 1, name]));
  if (signature) {
    line([]);
    line([null, null, signature.heading]);
    if (signature.position) line([null, null, signature.position]);
    for (let n = 0; n < 4; n += 1) line([]);
    line([null, null, signature.name], { bold: true, underline: signature.name !== '' });
    if (signature.nip) line([null, null, `NIP ${signature.nip}`]);
  }
  if (layout.footer) {
    line([]);
    line([layout.footer], { italic: true, color: { argb: 'FF4B5563' } });
  }
  sheet.commit();
}

/** Streams the workbook. Its last sheet can be uploaded again as is. */
export async function writeExcelReport(data: ReportData, layout: ReportLayout, stream: Writable): Promise<void> {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true, useSharedStrings: false });
  // Names that Excel or the importer give a meaning of their own.
  const taken = new Set([CANONICAL_SHEET, COVER_SHEET, 'History'].map((name) => name.toLowerCase()));
  const sheets = layout.sections.flatMap(({ kind, ...section }) => (kind === 'map' ? [] : [{ kind, section: { kind, ...section }, name: sheetName(section.title, taken) }]));
  // The cover also tells the importer which sheets only show what is in "Data Impor", when their names do not.
  const renamed = sheets.some(({ kind, name }) => name !== SECTION_TITLES[kind]);
  if (layout.letterhead || layout.signature || layout.footer || renamed) writeCover(workbook, data, layout, sheets.map((sheet) => sheet.name));
  for (const { kind, section, name } of sheets) SECTION_WRITERS[kind](workbook, data, name, section);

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
