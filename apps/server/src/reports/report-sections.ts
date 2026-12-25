import { addMonths } from '../utils/period';

import type { AmountBasis, RankingCriterion } from '../types/revenue';

export const REPORT_SECTIONS = ['summary', 'map', 'regions', 'ranking', 'monthly', 'targets', 'missing', 'text'] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

export const SECTION_TITLES: Record<ReportSection, string> = {
  summary: 'Ringkasan',
  map: 'Peta Penerimaan',
  regions: 'Rincian Wilayah',
  ranking: 'Peringkat',
  monthly: 'Rincian Bulanan',
  targets: 'Capaian Target',
  missing: 'Belum Lapor',
  text: 'Catatan',
};

export const BASIS_LABELS: Record<AmountBasis, string> = { gross: 'Bruto', share: 'Bagian provinsi', net: 'Netto' };

export const CRITERION_LABELS: Record<RankingCriterion, string> = {
  total: 'Total setoran',
  average_monthly: 'Rata-rata per bulan lapor',
  target_achievement: 'Capaian target',
  growth: 'Pertumbuhan',
  surplus: 'Surplus terhadap target',
  deficit: 'Defisit terhadap target',
};

/** Whether the criterion is measured in percent rather than rupiah. */
export function isPercentCriterion(criterion: RankingCriterion): boolean {
  return criterion === 'target_achievement' || criterion === 'growth';
}

/** A region that did not report is not a region that reported zero. */
export const NOT_REPORTED = 'Belum lapor';
export const NO_TARGET = 'Tanpa target';

/** In reports by someone limited to some regions, whose totals are not those of a whole province. */
export const SCOPE_NOTE = 'Hanya wilayah dalam cakupan akses pembuat laporan';

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export function periodLabel(period: string): string {
  return `${MONTH_NAMES[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`;
}

export interface MissingMonths {
  regionName: string;
  provinceName: string;
  /** "Jan–Mar 2026", "Mei 2026" */
  spans: string[];
  count: number;
}

/**
 * Missing reports by region. While regions are still joining, a line for each
 * month makes hundreds of pages that nobody reads.
 */
export function groupMissing(missing: ReadonlyArray<{ period: string; regionCode: string; regionName: string; provinceName: string }>): MissingMonths[] {
  const regions = new Map<string, { regionName: string; provinceName: string; periods: string[] }>();
  for (const { regionCode, regionName, provinceName, period } of missing) {
    const region = regions.get(regionCode) ?? { regionName, provinceName, periods: [] };
    region.periods.push(period);
    regions.set(regionCode, region);
  }
  const short = (period: string) => MONTH_NAMES[Number(period.slice(5)) - 1].slice(0, 3);
  return [...regions.values()]
    .map(({ regionName, provinceName, periods }) => {
      const spans: Array<[from: string, to: string]> = [];
      for (const period of periods.sort()) {
        const last = spans.at(-1);
        if (last && addMonths(last[1], 1) === period) last[1] = period;
        else spans.push([period, period]);
      }
      return {
        regionName, provinceName, count: periods.length,
        spans: spans.map(([from, to]) => (from === to ? `${short(to)} ${to.slice(0, 4)}` : `${short(from)}${from.slice(0, 4) === to.slice(0, 4) ? '' : ` ${from.slice(0, 4)}`}–${short(to)} ${to.slice(0, 4)}`)),
      };
    })
    .sort((a, b) => a.provinceName.localeCompare(b.provinceName, 'id') || a.regionName.localeCompare(b.regionName, 'id'));
}

export function rangeLabel(from: string, to: string): string {
  return from === to ? periodLabel(from) : `${periodLabel(from)} s.d. ${periodLabel(to)}`;
}
