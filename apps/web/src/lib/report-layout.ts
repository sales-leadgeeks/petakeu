import type { ReportSectionKind, ReportLayout } from "../types/printable-report";
import type { ReportSectionType, ReportTemplate } from "../types/report-template";

/** The same rules as `reports/report-layout.ts` on the server; a test holds both to the same cases. */

export const SECTION_TITLES: Record<ReportSectionKind, string> = {
  summary: "Ringkasan",
  map: "Peta Penerimaan",
  regions: "Rincian Wilayah",
  ranking: "Peringkat",
  monthly: "Rincian Bulanan",
  targets: "Capaian Target",
  missing: "Belum Lapor",
  text: "Catatan"
};

export const SECTION_KINDS: Record<ReportSectionType, ReportSectionKind> = {
  "executive-summary": "summary",
  "heatmap-snapshot": "map",
  regions: "regions",
  "top-10-rank": "ranking",
  monthly: "monthly",
  "fiscal-gap-analysis": "targets",
  missing: "missing",
  "custom-text": "text"
};

const ANNEXES: readonly ReportSectionKind[] = ["regions", "missing"];

export function layoutOfTemplate({ layout, branding }: Pick<ReportTemplate, "layout" | "branding">, today: Date = new Date()): ReportLayout {
  const { documentTitle, instansiName, address, logo, footer, city, pejabatJabatan, pejabatName, pejabatNIP, includeAnnexes } = branding;
  const sections = layout.map((section) => ({ kind: SECTION_KINDS[section.type], title: section.title, ...(section.type === "custom-text" ? { text: section.text ?? "" } : {}) }));
  const annexes = includeAnnexes ? ANNEXES.filter((kind) => sections.every((section) => section.kind !== kind)) : [];
  const date = today.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "long", year: "numeric" });
  return {
    title: documentTitle || "Laporan Penerimaan Daerah",
    letterhead: instansiName || address || logo ? { organization: instansiName, address, logo } : null,
    sections: [...sections, ...annexes.map((kind, index) => ({ kind, title: `Lampiran ${index + 1}: ${SECTION_TITLES[kind]}`, annex: true as const }))],
    footer,
    signature: pejabatName || pejabatJabatan ? { heading: [city, date].filter(Boolean).join(", "), position: pejabatJabatan, name: pejabatName, nip: pejabatNIP } : null
  };
}
