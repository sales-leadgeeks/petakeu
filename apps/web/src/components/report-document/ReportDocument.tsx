import { memo, type ReactNode } from "react";

import { formatCurrencyCompact, formatNumber } from "../../lib/format";
import { AMOUNT_BASIS_LABELS } from "../../lib/labels";
import { formatPeriod } from "../analytics/analytics-utils";

import { MonthlyChart } from "./MonthlyChart";
import { ReportMapFigure } from "./ReportMapFigure";

import type { LayoutSection, PrintableReport, ReportLayout, ReportSectionKind } from "../../types/printable-report";

/** Width of the text on A4 between the margins of the PDF. */
export const PAPER_WIDTH = "182mm";

const NOT_REPORTED = "Belum lapor";
const CRITERIA: Record<string, string> = {
  total: "Total setoran", average_monthly: "Rata-rata per bulan lapor", target_achievement: "Capaian target", growth: "Pertumbuhan", surplus: "Surplus terhadap target", deficit: "Defisit terhadap target"
};
const isPercent = (criterion: string) => criterion === "target_achievement" || criterion === "growth";
const [wholeFormat, senFormat] = [0, 2].map((digits) => new Intl.NumberFormat("id-ID", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const amountText = (value: number) => (Number.isInteger(value) ? wholeFormat : senFormat).format(value);
const rupiah = (value: number | null, missing = NOT_REPORTED) => (value === null ? missing : `${value < 0 ? "-" : ""}Rp ${amountText(Math.abs(value))}`);
/** Two decimals, and sen with two digits or none, as in the other files of the report: 99,96% is not 100%. */
const percentFormat = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = (value: number | null) => (value === null ? "–" : `${percentFormat.format(value)}%`);
/** "Agu 2026" in tables; written out in the heading. */
const longPeriod = (period: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period}-01T00:00:00Z`));

interface ReportDocumentProps {
  report: PrintableReport;
  /** Only so many rows of each table, for a preview. */
  maxRows?: number;
}

/**
 * A report as it is printed: `/print/report` shows it to the browser that
 * makes the PDF, and the template editor as a preview. Always black on white.
 */
export const ReportDocument = memo(function ReportDocument({ report, maxRows = Infinity }: ReportDocumentProps) {
  const { layout, query } = report;
  const show = (section: LayoutSection, index: number) => (
    <section key={index} className="mb-5">
      <h2 className="mb-2 break-after-avoid border-b border-emerald-700 pb-1 font-heading text-[12pt] font-bold text-emerald-800">{section.title}</h2>
      {SECTIONS[section.kind]({ report, section, maxRows })}
    </section>
  );
  return (
    <article className="bg-white text-[9.5pt] [overflow-wrap:anywhere] leading-normal text-slate-900" style={{ width: PAPER_WIDTH }}>
      {layout.letterhead && <Letterhead {...layout.letterhead} />}
      <header className="mb-5 pt-1 text-center">
        <h1 className="font-heading text-[17pt] font-bold leading-tight">{layout.title}</h1>
        <p className="mt-1 text-slate-700">
          {query.from === query.to ? longPeriod(query.to) : `${longPeriod(query.from)} s.d. ${longPeriod(query.to)}`}
        </p>
        <p className="text-[8pt] text-slate-600">Peringkat dan peta menurut {AMOUNT_BASIS_LABELS[query.amountBasis].toLowerCase()}</p>
        {query.limited && <p className="text-[8pt] text-slate-600">Hanya wilayah dalam cakupan akses pembuat laporan</p>}
      </header>
      {layout.sections.filter((section) => !section.annex).map(show)}
      {layout.signature && <Signature {...layout.signature} />}
      {layout.sections.filter((section) => section.annex).map((section, index) => (
        // Annexes begin on a page of their own.
        <div key={index} className={index === 0 ? "break-before-page pt-1" : undefined}>{show(section, index)}</div>
      ))}
    </article>
  );
});

function Letterhead({ organization, address, logo }: NonNullable<ReportLayout["letterhead"]>) {
  return (
    <div className="mb-5 flex items-center gap-4 border-b-4 border-double border-slate-900 pb-3">
      {logo && <img src={logo} alt="" className="h-[18mm] w-[18mm] shrink-0 object-contain" />}
      <div className={`min-w-0 flex-1 text-center ${logo ? "pr-[calc(18mm+1rem)]" : ""}`}>
        {organization && <p className="font-heading text-[14pt] font-bold uppercase leading-tight tracking-wide">{organization}</p>}
        {address && <p className="mt-1 whitespace-pre-line text-[8.5pt] text-slate-700">{address}</p>}
      </div>
    </div>
  );
}

function Signature({ heading, position, name, nip }: NonNullable<ReportLayout["signature"]>) {
  return (
    <div className="ml-auto mt-10 w-[75mm] break-inside-avoid text-center">
      <p>{heading}</p>
      {position && <p>{position}</p>}
      <p className="mt-[20mm] font-bold underline underline-offset-2">{name}</p>
      {nip && <p>NIP {nip}</p>}
    </div>
  );
}

interface SectionProps {
  report: PrintableReport;
  section: LayoutSection;
  maxRows: number;
}

interface Column {
  label: string;
  numeric?: boolean;
  width?: string;
}

function Table({ columns, rows, total, maxRows }: { columns: Column[]; rows: ReactNode[][]; total?: ReactNode[]; maxRows: number }) {
  const cell = (column: Column) => `px-1.5 py-[3px] ${column.numeric ? "text-right tabular-nums whitespace-nowrap" : ""}`;
  return (
    <>
      <table className="w-full border-collapse text-[8pt]">
        <thead>
          <tr className="bg-emerald-800 text-left text-white">
            {columns.map((column) => <th key={column.label} scope="col" className={cell(column)} style={{ width: column.width }}>{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, maxRows).map((row, index) => (
            <tr key={index} className="break-inside-avoid border-b border-slate-200 even:bg-slate-50">
              {row.map((value, column) => <td key={column} className={cell(columns[column])}>{value}</td>)}
            </tr>
          ))}
          {total && (
            <tr className="break-inside-avoid border-t-2 border-slate-800 font-bold">
              {total.map((value, column) => <td key={column} className={cell(columns[column])}>{value}</td>)}
            </tr>
          )}
        </tbody>
      </table>
      {rows.length > maxRows && <p className="mt-1 text-[8pt] text-slate-600">… dan {formatNumber(rows.length - maxRows)} baris lainnya di berkas laporan</p>}
    </>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-[8.5pt] text-slate-600">{children}</p>;

const SECTIONS: Record<ReportSectionKind, (props: SectionProps) => ReactNode> = {
  summary: ({ report: { totals, expected, received } }) => {
    const figures: Array<[string, string, string?]> = [
      ["Total bruto", totals.gross === null ? NOT_REPORTED : formatCurrencyCompact(totals.gross), rupiah(totals.gross, "")],
      ["Bagian provinsi", totals.share === null ? NOT_REPORTED : formatCurrencyCompact(totals.share), rupiah(totals.share, "")],
      ["Total netto", totals.net === null ? NOT_REPORTED : formatCurrencyCompact(totals.net), rupiah(totals.net, "")],
      ["Total target", totals.target === null ? "Tanpa target" : formatCurrencyCompact(totals.target), rupiah(totals.target, "")],
      ["Capaian wilayah bertarget", percent(totals.achievementPercentage)],
      ["Laporan diterima", `${formatNumber(received)} dari ${formatNumber(expected)}`]
    ];
    return (
      <dl className="grid grid-cols-3 gap-2">
        {figures.map(([label, value, exact]) => (
          <div key={label} className="break-inside-avoid rounded-md border border-slate-300 px-3 py-2">
            <dt className="text-[8pt] text-slate-600">{label}</dt>
            <dd className="font-heading text-[13pt] font-bold leading-tight">{value}</dd>
            {exact && <dd className="text-[7.5pt] tabular-nums text-slate-600">{exact}</dd>}
          </div>
        ))}
      </dl>
    );
  },
  map: ({ report: { map, query } }) => (map ? <ReportMapFigure map={map} basis={AMOUNT_BASIS_LABELS[query.amountBasis]} /> : <Note>Batas wilayah belum tersedia.</Note>),
  regions: ({ report: { regions, totals }, maxRows }) => (
    <Table
      maxRows={maxRows}
      columns={[{ label: "Wilayah" }, { label: "Provinsi" }, { label: "Bruto", numeric: true }, { label: "Bagian provinsi", numeric: true }, { label: "Netto", numeric: true }]}
      rows={regions.map((region) => [region.regionName, region.provinceName, rupiah(region.gross), region.gross === null ? "" : rupiah(region.share), region.gross === null ? "" : rupiah(region.net)])}
      total={["Total", "", rupiah(totals.gross), rupiah(totals.share), rupiah(totals.net)]}
    />
  ),
  ranking: ({ report: { ranking, unranked, query }, maxRows }) => {
    if (ranking.length === 0) return <Note>Belum ada wilayah yang dapat diperingkat dengan kriteria ini.</Note>;
    const show = isPercent(query.rankingCriterion) ? percent : rupiah;
    const basis = AMOUNT_BASIS_LABELS[query.amountBasis].toLowerCase();
    const byBasis = ["total", "average_monthly"].includes(query.rankingCriterion);
    const largest = Math.max(...ranking.map((region) => Math.abs(region.rankingValue))) || 1;
    return (
      <>
        <Table
          maxRows={maxRows}
          columns={[{ label: "#", numeric: true, width: "6%" }, { label: "Wilayah" }, { label: "", width: "26%" }, { label: `${CRITERIA[query.rankingCriterion] ?? "Nilai"}${byBasis ? ` (${basis})` : ""}`, numeric: true }, { label: `Periode sebelumnya (${basis})`, numeric: true }, { label: "Pertumbuhan", numeric: true }]}
          rows={ranking.map((region) => [
            region.rank, region.regionName, <span key="bar" className={`block h-2 rounded-r-sm ${region.rankingValue < 0 ? "bg-[#be123c]" : "bg-[#047857]"}`} style={{ width: `${(Math.abs(region.rankingValue) / largest) * 100}%` }} />,
            show(region.rankingValue), rupiah(region.previousActual), percent(region.growthPercentage)
          ])}
        />
        {unranked > 0 && <Note>{formatNumber(unranked)} wilayah tidak diperingkat karena datanya belum tersedia.</Note>}
      </>
    );
  },
  monthly: ({ report: { months }, maxRows }) => (
    <>
      {months.length > 1 && <MonthlyChart months={months} />}
      <Table
        maxRows={maxRows}
        columns={[{ label: "Periode" }, { label: "Bruto", numeric: true }, { label: "Netto", numeric: true }, { label: "Target", numeric: true }, { label: "Lapor", numeric: true }]}
        rows={months.map((month) => [formatPeriod(month.period), rupiah(month.gross), month.gross === null ? "" : rupiah(month.net), rupiah(month.target, "Tanpa target"), `${formatNumber(month.reported)}/${formatNumber(month.expected)}`])}
      />
    </>
  ),
  targets: ({ report: { regions }, maxRows }) => {
    const targeted = regions.filter((region) => region.target !== null);
    if (targeted.length === 0) return <Note>Belum ada target yang diisi untuk wilayah dan periode ini.</Note>;
    return (
      <>
        <Table
          maxRows={maxRows}
          columns={[{ label: "Wilayah" }, { label: "Realisasi bruto", numeric: true }, { label: "Target", numeric: true }, { label: "Capaian", numeric: true }, { label: "Selisih", numeric: true }]}
          rows={targeted.map((region) => [region.regionName, rupiah(region.targetedGross), rupiah(region.target), percent(region.achievementPercentage), rupiah(region.variance, "–")])}
        />
        {targeted.length < regions.length && <Note>{formatNumber(regions.length - targeted.length)} wilayah belum memiliki target.</Note>}
      </>
    );
  },
  missing: ({ report: { missing }, maxRows }) =>
    missing.length === 0 ? (
      <Note>Semua wilayah sudah melapor untuk seluruh periode ini.</Note>
    ) : (
      <Table maxRows={maxRows} columns={[{ label: "Wilayah" }, { label: "Provinsi" }, { label: "Bulan yang belum dilaporkan" }, { label: "Jumlah", numeric: true }]} rows={missing.map((region) => [region.regionName, region.provinceName, region.spans.join(", "), formatNumber(region.count)])} />
    ),
  // The reminder is for whoever edits the template, not for the reader of the report.
  text: ({ section, maxRows }) => <p className="whitespace-pre-line">{section.text || (Number.isFinite(maxRows) && <span className="text-slate-500">(Teks belum diisi)</span>)}</p>
};
