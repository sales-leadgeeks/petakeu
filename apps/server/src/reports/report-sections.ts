import type { AmountBasis, RankingCriterion } from '../types/revenue';
import type { ReportType } from '../types/report';

export const REPORT_SECTIONS = ['summary', 'regions', 'ranking', 'monthly', 'targets', 'missing'] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

export const SECTION_TITLES: Record<ReportSection, string> = {
  summary: 'Ringkasan',
  regions: 'Rincian Wilayah',
  ranking: 'Peringkat',
  monthly: 'Rincian Bulanan',
  targets: 'Capaian Target',
  missing: 'Belum Lapor',
};

export const SECTIONS_BY_TYPE: Record<ReportType, readonly ReportSection[]> = {
  full: REPORT_SECTIONS,
  'executive-summary': ['summary', 'ranking', 'monthly'],
  rankings: ['summary', 'ranking'],
  'monthly-breakdown': ['summary', 'monthly'],
  'target-achievement': ['summary', 'targets'],
  'missing-data': ['summary', 'missing'],
};

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  full: 'Lengkap',
  'executive-summary': 'Ringkasan eksekutif',
  rankings: 'Peringkat',
  'monthly-breakdown': 'Rincian bulanan',
  'target-achievement': 'Pencapaian target',
  'missing-data': 'Audit data belum lapor',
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

export function rangeLabel(from: string, to: string): string {
  return from === to ? periodLabel(from) : `${periodLabel(from)} s.d. ${periodLabel(to)}`;
}
