import PDFDocument from 'pdfkit';

import { MAX_REPORT_LOGO_BYTES } from '../validators/report';

import {
  BASIS_LABELS,
  CRITERION_LABELS,
  NOT_REPORTED,
  NO_TARGET,
  SCOPE_NOTE,
  SECTION_TITLES,
  isPercentCriterion,
  periodLabel,
  rangeLabel,
  type ReportSection,
} from './report-sections';

import type { ReportData } from './report-data';
import type { ReportBranding } from '../types/report';
import type { Writable } from 'node:stream';

const MARGIN = 40;
const HEADER_BOTTOM = 104;
const FOOTER_HEIGHT = 40;
const ROW_HEIGHT = 16;
const COLORS = { text: '#111827', muted: '#4B5563', line: '#D1D5DB', accent: '#047857', stripe: '#F3F4F6' };

const rupiahFormat = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupiah = (value: number | null, missing = NOT_REPORTED) => (value === null ? missing : `${value < 0 ? '-' : ''}Rp ${rupiahFormat.format(Math.abs(value))}`);
const percent = (value: number | null) => (value === null ? '–' : `${percentFormat.format(value)}%`);

/** A logo that is really a bounded PNG or JPEG, checked again because jobs can outlive the validation that let them in. */
export function decodeSafeLogo(branding: ReportBranding | undefined): Buffer | undefined {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(branding?.logo?.dataUri ?? '');
  if (!match || match[2].length % 4 !== 0) return undefined;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_REPORT_LOGO_BYTES) return undefined;
  const magic = match[1] === 'image/png' ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) : Buffer.from([0xff, 0xd8, 0xff]);
  return bytes.subarray(0, magic.length).equals(magic) ? bytes : undefined;
}

interface PdfColumn {
  header: string;
  /** Share of the page width. */
  width: number;
  align?: 'left' | 'right';
}

class ReportPdf {
  private readonly doc: PDFKit.PDFDocument;
  private readonly logo: Buffer | undefined;

  constructor(stream: Writable, private readonly branding: ReportBranding, title: string) {
    // Pages are buffered so that every footer can say "page x of y".
    this.doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true, info: { Title: title, Producer: 'Petakeu' }, lang: 'id-ID' });
    this.logo = decodeSafeLogo(branding);
    this.doc.pipe(stream);
    this.doc.on('pageAdded', () => this.drawHeader());
    this.drawHeader();
  }

  onError(listener: (error: Error) => void): void {
    this.doc.on('error', listener);
  }

  private get width(): number {
    return this.doc.page.width - 2 * MARGIN;
  }

  private get bottom(): number {
    return this.doc.page.height - MARGIN - FOOTER_HEIGHT;
  }

  private drawHeader(): void {
    const { doc, branding, logo } = this;
    if (!branding.organizationName && !branding.header && !logo) {
      doc.y = MARGIN;
      return;
    }
    const textX = logo ? MARGIN + 72 : MARGIN;
    const options = { width: MARGIN + this.width - textX, align: logo ? ('left' as const) : ('center' as const), lineBreak: false };
    if (logo) doc.image(logo, MARGIN, 36, { fit: [56, 56] });
    if (branding.organizationName) doc.font('Helvetica-Bold').fontSize(12).fillColor(COLORS.text).text(branding.organizationName, textX, 42, options);
    if (branding.header) {
      doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted).text(branding.header, textX, branding.organizationName ? 61 : 46, options);
    }
    doc.moveTo(MARGIN, HEADER_BOTTOM).lineTo(MARGIN + this.width, HEADER_BOTTOM).strokeColor(COLORS.line).stroke();
    doc.x = MARGIN;
    doc.y = HEADER_BOTTOM + 12;
  }

  private ensureSpace(height: number): void {
    if (this.doc.y + height > this.bottom) this.doc.addPage();
  }

  title(text: string, subtitles: string[]): void {
    this.doc.font('Helvetica-Bold').fontSize(18).fillColor(COLORS.text).text(text, MARGIN, this.doc.y, { width: this.width, align: 'center' });
    for (const subtitle of subtitles) this.doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(subtitle, { width: this.width, align: 'center' });
    this.doc.moveDown(1);
  }

  heading(text: string): void {
    this.ensureSpace(80); // Never leave a heading alone at the bottom of a page.
    this.doc.moveDown(0.6);
    this.doc.font('Helvetica-Bold').fontSize(13).fillColor(COLORS.accent).text(text, MARGIN, this.doc.y, { width: this.width });
    this.doc.moveDown(0.3);
  }

  note(text: string): void {
    this.ensureSpace(24);
    this.doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted).text(text, MARGIN, this.doc.y + 3, { width: this.width });
    this.doc.moveDown(0.4);
  }

  scorecards(cards: Array<[label: string, value: string]>): void {
    const { doc } = this;
    const perRow = 3;
    const gap = 10;
    const cardWidth = (this.width - gap * (perRow - 1)) / perRow;
    for (let start = 0; start < cards.length; start += perRow) {
      this.ensureSpace(58);
      const top = doc.y;
      cards.slice(start, start + perRow).forEach(([label, value], index) => {
        const x = MARGIN + index * (cardWidth + gap);
        doc.roundedRect(x, top, cardWidth, 46, 4).strokeColor(COLORS.line).stroke();
        doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted).text(label, x + 8, top + 8, { width: cardWidth - 16, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(COLORS.text).text(value, x + 8, top + 24, { width: cardWidth - 16, lineBreak: false, ellipsis: true });
      });
      doc.x = MARGIN;
      doc.y = top + 56;
    }
  }

  table(columns: PdfColumn[], rows: string[][], total?: string[]): void {
    const { doc } = this;
    const widths = columns.map((column) => column.width * this.width);
    const drawRow = (cells: string[], style: 'header' | 'body' | 'total', striped = false) => {
      const y = doc.y;
      if (style === 'header') doc.rect(MARGIN, y, this.width, ROW_HEIGHT).fill(COLORS.accent);
      else if (striped) doc.rect(MARGIN, y, this.width, ROW_HEIGHT).fill(COLORS.stripe);
      doc.font(style === 'body' ? 'Helvetica' : 'Helvetica-Bold').fontSize(8).fillColor(style === 'header' ? '#FFFFFF' : COLORS.text);
      let x = MARGIN;
      cells.forEach((cell, index) => {
        doc.text(cell, x + 4, y + 4.5, { width: widths[index] - 8, align: columns[index].align ?? 'left', lineBreak: false, ellipsis: true });
        x += widths[index];
      });
      doc.x = MARGIN;
      doc.y = y + ROW_HEIGHT;
    };
    const headers = columns.map((column) => column.header);
    const drawBreakable = (cells: string[], style: 'body' | 'total', striped: boolean) => {
      if (doc.y + ROW_HEIGHT > this.bottom) {
        doc.addPage();
        drawRow(headers, 'header');
      }
      drawRow(cells, style, striped);
    };
    this.ensureSpace(3 * ROW_HEIGHT);
    drawRow(headers, 'header');
    rows.forEach((row, index) => drawBreakable(row, 'body', index % 2 === 1));
    if (total) {
      drawBreakable(total, 'total', false);
      doc.moveTo(MARGIN, doc.y - ROW_HEIGHT).lineTo(MARGIN + this.width, doc.y - ROW_HEIGHT).strokeColor(COLORS.text).lineWidth(0.8).stroke().lineWidth(1);
    }
    doc.moveDown(0.5);
  }

  signature(text: string): void {
    this.ensureSpace(110);
    const x = MARGIN + this.width - 220;
    const y = this.doc.y + 20;
    this.doc.font('Helvetica-Bold').fontSize(9).fillColor(COLORS.text).text('Penandatangan Resmi', x, y, { width: 220, align: 'center' });
    this.doc.moveTo(x + 30, y + 62).lineTo(x + 190, y + 62).strokeColor(COLORS.muted).stroke();
    this.doc.font('Helvetica').fontSize(9).text(text, x, y + 68, { width: 220, align: 'center' });
  }

  end(): void {
    const { doc } = this;
    const { start, count } = doc.bufferedPageRange();
    for (let index = 0; index < count; index += 1) {
      doc.switchToPage(start + index);
      doc.page.margins.bottom = 0; // Text below the margin would otherwise open a new page.
      const y = doc.page.height - MARGIN - 6;
      doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted);
      if (this.branding.footer) doc.text(this.branding.footer, MARGIN, y - 12, { width: this.width, align: 'center', lineBreak: false });
      doc.text(`Halaman ${index + 1} dari ${count}`, MARGIN, y, { width: this.width, align: 'center', lineBreak: false });
    }
    doc.end();
  }
}

const SECTION_WRITERS: Record<ReportSection, (pdf: ReportPdf, data: ReportData) => void> = {
  summary(pdf, data) {
    const { totals } = data;
    pdf.heading(SECTION_TITLES.summary);
    if (data.query.scope) pdf.note(SCOPE_NOTE);
    pdf.scorecards([
      ['Total bruto', rupiah(totals.gross)],
      ['Bagian provinsi', rupiah(totals.share)],
      ['Total netto', rupiah(totals.net)],
      ['Total target', rupiah(totals.target, NO_TARGET)],
      ['Capaian wilayah bertarget', percent(totals.achievementPercentage)],
      ['Laporan diterima', `${data.expected - data.missing.length} dari ${data.expected}`],
    ]);
  },
  regions(pdf, data) {
    pdf.heading(SECTION_TITLES.regions);
    pdf.table(
      [
        { header: 'Wilayah', width: 0.34 },
        { header: 'Bruto', width: 0.22, align: 'right' },
        { header: 'Bagian provinsi', width: 0.22, align: 'right' },
        { header: 'Netto', width: 0.22, align: 'right' },
      ],
      data.regions.map((region) => [region.regionName, rupiah(region.gross), region.gross === null ? '' : rupiah(region.share), region.gross === null ? '' : rupiah(region.net)]),
      ['TOTAL', rupiah(data.totals.gross), rupiah(data.totals.share), rupiah(data.totals.net)],
    );
  },
  ranking(pdf, data) {
    const { rankingCriterion } = data.query;
    pdf.heading(`${data.ranking.length || 10} Besar – ${CRITERION_LABELS[rankingCriterion]}`);
    if (data.ranking.length === 0) {
      pdf.note('Belum ada wilayah yang dapat diperingkat dengan kriteria ini.');
      return;
    }
    const value = isPercentCriterion(rankingCriterion) ? percent : rupiah;
    pdf.table(
      [
        { header: '#', width: 0.06, align: 'right' },
        { header: 'Wilayah', width: 0.32 },
        { header: CRITERION_LABELS[rankingCriterion], width: 0.24, align: 'right' },
        { header: 'Periode sebelumnya', width: 0.22, align: 'right' },
        { header: 'Pertumbuhan', width: 0.16, align: 'right' },
      ],
      data.ranking.map((region) => [
        String(region.rank), region.regionName, value(region.rankingValue), rupiah(region.previousActual), percent(region.growthPercentage),
      ]),
    );
    if (data.unranked > 0) pdf.note(`${data.unranked} wilayah tidak diperingkat karena datanya belum tersedia.`);
  },
  monthly(pdf, data) {
    pdf.heading(SECTION_TITLES.monthly);
    pdf.table(
      [
        { header: 'Periode', width: 0.2 },
        { header: 'Bruto', width: 0.23, align: 'right' },
        { header: 'Netto', width: 0.23, align: 'right' },
        { header: 'Target', width: 0.2, align: 'right' },
        { header: 'Lapor', width: 0.14, align: 'right' },
      ],
      data.months.map((month) => [
        periodLabel(month.period), rupiah(month.gross), rupiah(month.net), rupiah(month.target, NO_TARGET), `${month.reported}/${month.expected}`,
      ]),
    );
  },
  targets(pdf, data) {
    pdf.heading(SECTION_TITLES.targets);
    const withTarget = data.regions.filter((region) => region.target !== null);
    if (withTarget.length === 0) {
      pdf.note('Belum ada target yang diisi untuk wilayah dan periode ini.');
      return;
    }
    pdf.table(
      [
        { header: 'Wilayah', width: 0.32 },
        { header: 'Realisasi bruto', width: 0.21, align: 'right' },
        { header: 'Target', width: 0.21, align: 'right' },
        { header: 'Capaian', width: 0.1, align: 'right' },
        { header: 'Selisih', width: 0.16, align: 'right' },
      ],
      withTarget.map((region) => [
        region.regionName, rupiah(region.targetedGross), rupiah(region.target), percent(region.achievementPercentage), rupiah(region.variance, '–'),
      ]),
    );
    if (withTarget.length < data.regions.length) pdf.note(`${data.regions.length - withTarget.length} wilayah belum memiliki target.`);
  },
  missing(pdf, data) {
    pdf.heading(SECTION_TITLES.missing);
    if (data.missing.length === 0) {
      pdf.note('Semua wilayah sudah melapor untuk seluruh periode ini.');
      return;
    }
    pdf.table(
      [{ header: 'Periode', width: 0.22 }, { header: 'Wilayah', width: 0.44 }, { header: 'Provinsi', width: 0.34 }],
      data.missing.map((report) => [periodLabel(report.period), report.regionName, report.provinceName]),
    );
  },
};

export async function writePdfReport(
  data: ReportData,
  sections: readonly ReportSection[],
  stream: Writable,
  options: { title?: string; branding?: ReportBranding } = {},
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const title = options.title ?? 'Laporan Penerimaan Daerah';
    stream.once('error', reject);
    stream.once('finish', resolve);
    const pdf = new ReportPdf(stream, options.branding ?? {}, title);
    pdf.onError(reject);
    pdf.title(title, [
      `Periode ${rangeLabel(data.query.from, data.query.to)}`,
      `Basis ${BASIS_LABELS[data.query.amountBasis].toLowerCase()}`,
    ]);
    for (const section of sections) SECTION_WRITERS[section](pdf, data);
    if (options.branding?.signatureText) pdf.signature(options.branding.signatureText);
    pdf.end();
  });
}
