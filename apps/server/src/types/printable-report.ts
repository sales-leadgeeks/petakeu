import type { ReportData } from '../reports/report-data';
import type { ReportLayout } from '../reports/report-layout';
import type { MissingMonths } from '../reports/report-sections';

/** Shapes for an SVG, in degrees. */
export interface ReportMap {
  /** x, y, width, height */
  viewBox: [number, number, number, number];
  /** `classIndex` null: did not report. */
  regions: Array<{ id: string; name: string; path: string; classIndex: number | null }>;
  /** Outlines, when the map shows more than one province. */
  provinces: string[];
  classes: Array<{ min: number; max: number }>;
}

/** All that the print page of the web app needs to show a report. */
export interface PrintableReport extends Omit<ReportData, 'query' | 'missing'> {
  missing: MissingMonths[];
  /** How many reports arrived, of `expected`. */
  received: number;
  query: Pick<ReportData['query'], 'from' | 'to' | 'amountBasis' | 'rankingCriterion'> & {
    /** The maker may see only some regions, so the totals are not those of a whole province. */
    limited: boolean;
  };
  layout: ReportLayout;
  map: ReportMap | null;
  madeAt: string;
}
