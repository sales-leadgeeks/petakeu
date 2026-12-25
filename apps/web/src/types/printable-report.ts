import type { ReportAmountBasis } from "./report";

export type ReportSectionKind = "summary" | "map" | "regions" | "ranking" | "monthly" | "targets" | "missing" | "text";

export interface LayoutSection {
  kind: ReportSectionKind;
  title: string;
  text?: string;
  /** Follows the signature. */
  annex?: true;
}

/** What stands in a report, in which order, and on whose paper. */
export interface ReportLayout {
  title: string;
  letterhead: { organization: string; address: string; logo: string } | null;
  sections: LayoutSection[];
  footer: string;
  signature: { heading: string; position: string; name: string; nip: string } | null;
}

export interface ReportRegionRow {
  regionId: string;
  regionCode: string;
  regionName: string;
  provinceId: string | null;
  provinceName: string;
  reportedMonths: number;
  /** By the amount the report is about. */
  actual: number | null;
  averageMonthly: number | null;
  surplus: number | null;
  deficit: number | null;
  gross: number | null;
  share: number | null;
  net: number | null;
  target: number | null;
  targetedGross: number | null;
  achievementPercentage: number | null;
  variance: number | null;
  previousActual: number | null;
  growthPercentage: number | null;
}

/** All that a report shows (`GET /print/report`, and one month of it from `GET /report-templates/preview-data`). */
export interface PrintableReport {
  layout: ReportLayout;
  query: { from: string; to: string; amountBasis: ReportAmountBasis; rankingCriterion: string; limited: boolean };
  totals: { gross: number | null; share: number | null; net: number | null; target: number | null; achievementPercentage: number | null };
  regions: ReportRegionRow[];
  ranking: Array<ReportRegionRow & { rank: number; rankingValue: number }>;
  unranked: number;
  months: Array<{ period: string; gross: number | null; share: number | null; net: number | null; target: number | null; reported: number; expected: number }>;
  /** Regions with months that were not reported; `spans` like "Jan–Mar 2026". */
  missing: Array<{ regionName: string; provinceName: string; spans: string[]; count: number }>;
  /** How many reports arrived, of `expected`. */
  received: number;
  expected: number;
  map: {
    viewBox: [number, number, number, number];
    regions: Array<{ id: string; name: string; path: string; classIndex: number | null }>;
    provinces: string[];
    classes: Array<{ min: number; max: number }>;
  } | null;
  madeAt: string;
}
