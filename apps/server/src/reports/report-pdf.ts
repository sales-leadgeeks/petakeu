import PDFDocument from 'pdfkit';

import {
  BASIS_LABELS,
  CRITERION_LABELS,
  NOT_REPORTED,
  NO_TARGET,
  SCOPE_NOTE,
  groupMissing,
  isPercentCriterion,
  periodLabel,
  rangeLabel,
  type ReportSection,
} from './report-sections';
import { readLogo } from './report-logo';

import type { LayoutSection, ReportLayout } from './report-layout';
import type { ReportData } from './report-data';
import type { Writable } from 'node:stream';

const MARGIN = 40;
const HEADER_BOTTOM = 104;
const FOOTER_HEIGHT = 40;
const ROW_HEIGHT = 16;
const SPANS_PER_LINE = 3;
const COLORS = { text: '#111827', muted: '#4B5563', line: '#D1D5DB', accent: '#047857', stripe: '#F3F4F6' };

/** With two digits for the sen, or none. */
const [wholeFormat, senFormat] = [0, 2].map((digits) => new Intl.NumberFormat('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const amountText = (value: number) => (Number.isInteger(value) ? wholeFormat : senFormat).format(value);
const percentFormat = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupiah = (value: number | null, missing = NOT_REPORTED) => (value === null ? missing : `${value < 0 ? '-' : ''}Rp ${amountText(Math.abs(value))}`);
const percent = (value: number | null) => (value === null ? '–' : `${percentFormat.format(value)}%`);

interface PdfColumn {
  header: string;
  /** Share of the page width. */
  width: number;
  align?: 'left' | 'right';
}

class ReportPdf {
  private readonly doc: PDFKit.PDFDocument;
  private readonly logo: Buffer | undefined;

  constructor(stream: Writable, private readonly layout: ReportLayout) {
    // Pages are buffered so that every footer can say "page x of y".
    this.doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true, info: { Title: layout.title, Producer: 'Petakeu' }, lang: 'id-ID' });
    this.logo = readLogo(layout.letterhead?.logo ?? '')?.bytes;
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
    const { doc, logo } = this;
    const { organization = '', address = '' } = this.layout.letterhead ?? {};
    if (!organization && !address && !logo) {
      doc.y = MARGIN;
      return;
    }
    const textX = logo ? MARGIN + 72 : MARGIN;
    const options = { width: MARGIN + this.width - textX, align: logo ? ('left' as const) : ('center' as const) };
    if (logo) doc.image(logo, MARGIN, 36, { fit: [56, 56] });
    if (organization) doc.font('Helvetica-Bold').fontSize(12).fillColor(COLORS.text).text(organization, textX, 42, { ...options, height: 28, ellipsis: true });
    if (address) doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted).text(address, textX, organization ? doc.y + 2 : 46, { ...options, height: HEADER_BOTTOM - 6 - doc.y, ellipsis: true });
    doc.moveTo(MARGIN, HEADER_BOTTOM).lineTo(MARGIN + this.width, HEADER_BOTTOM).strokeColor(COLORS.line).stroke();
    doc.x = MARGIN;
    doc.y = HEADER_BOTTOM + 12;
  }

  private ensureSpace(height: number): void {
    if (this.doc.y + height > this.bottom) this.doc.addPage();
  }

  newPage(): void {
    this.doc.addPage();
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

  paragraph(text: string): void {
    const { doc } = this;
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);
    for (const line of text.split(/\r?\n/)) {
      this.ensureSpace(14);
      doc.text(line || ' ', MARGIN, doc.y, { width: this.width, lineGap: 2 });
    }
    doc.moveDown(0.5);
  }

  signature({ heading, position, name, nip }: NonNullable<ReportLayout['signature']>): void {
    this.ensureSpace(150);
    const { doc } = this;
    const [x, options] = [MARGIN + this.width - 220, { width: 220, align: 'center' as const }];
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.text).text(heading, x, doc.y + 20, options);
    if (position) doc.text(position, x, doc.y + 2, options);
    // Room for the signature itself.
    doc.font('Helvetica-Bold').text(name, x, doc.y + 58, { ...options, underline: name !== '' });
    if (nip) doc.font('Helvetica').text(`NIP ${nip}`, x, doc.y + 2, options);
    doc.x = MARGIN;
  }

  end(): void {
    const { doc } = this;
    const { start, count } = doc.bufferedPageRange();
    for (let index = 0; index < count; index += 1) {
      doc.switchToPage(start + index);
      doc.page.margins.bottom = 0; // Text below the margin would otherwise open a new page.
      const y = doc.page.height - MARGIN - 6;
      doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted);
      if (this.layout.footer) doc.text(this.layout.footer, MARGIN, y - 12, { width: this.width, align: 'center', lineBreak: false });
      doc.text(`Halaman ${index + 1} dari ${count}`, MARGIN, y, { width: this.width, align: 'center', lineBreak: false });
    }
    doc.end();
  }
}

const SECTION_WRITERS: Record<ReportSection, (pdf: ReportPdf, data: ReportData, section: LayoutSection) => void> = {
  // Drawn by the visual PDF only.
  map: () => undefined,
  text(pdf, _data, { title, text = '' }) {
    pdf.heading(title);
    pdf.paragraph(text);
  },
  summary(pdf, data, { title }) {
    const { totals } = data;
    pdf.heading(title);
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
  regions(pdf, data, { title }) {
    pdf.heading(title);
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
  ranking(pdf, data, { title }) {
    const { rankingCriterion } = data.query;
    pdf.heading(title);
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
  monthly(pdf, data, { title }) {
    pdf.heading(title);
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
  targets(pdf, data, { title }) {
    pdf.heading(title);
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
  missing(pdf, data, { title }) {
    pdf.heading(title);
    if (data.missing.length === 0) {
      pdf.note('Semua wilayah sudah melapor untuk seluruh periode ini.');
      return;
    }
    pdf.table(
      [{ header: 'Wilayah', width: 0.3 }, { header: 'Provinsi', width: 0.25 }, { header: 'Bulan yang belum dilaporkan', width: 0.35 }, { header: 'Jumlah', width: 0.1, align: 'right' }],
      groupMissing(data.missing).flatMap(({ regionName, provinceName, spans, count }) =>
        // Cells have one line, so many separate months continue on the next.
        Array.from({ length: Math.ceil(spans.length / SPANS_PER_LINE) }, (_, line) => [
          ...(line === 0 ? [regionName, provinceName] : ['', '']), spans.slice(line * SPANS_PER_LINE, (line + 1) * SPANS_PER_LINE).join(', '), line === 0 ? String(count) : '',
        ]),
      ),
    );
  },
};

/** The plain PDF: tables and text, for when the visual one cannot be made. `notice` says why something is missing. */
export async function writePdfReport(data: ReportData, layout: ReportLayout, stream: Writable, notice?: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    stream.once('error', reject);
    stream.once('finish', resolve);
    const pdf = new ReportPdf(stream, layout);
    pdf.onError(reject);
    pdf.title(layout.title, [
      `Periode ${rangeLabel(data.query.from, data.query.to)}`,
      `Basis ${BASIS_LABELS[data.query.amountBasis].toLowerCase()}`,
    ]);
    if (notice) pdf.note(notice);
    const write = (section: LayoutSection) => SECTION_WRITERS[section.kind](pdf, data, section);
    layout.sections.filter((section) => !section.annex).forEach(write);
    if (layout.signature) pdf.signature(layout.signature);
    const annexes = layout.sections.filter((section) => section.annex);
    if (annexes.length > 0) pdf.newPage();
    annexes.forEach(write);
    pdf.end();
  });
}
