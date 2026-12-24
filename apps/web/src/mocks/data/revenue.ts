/**
 * MSW counterpart of the server's read model (`revenue-read-model.ts`): every
 * revenue endpoint of the mock is computed from the same payments and targets,
 * with the same rules. Null means "not reported", never zero.
 */
import { buildQuantileLegend, classifyQuantile } from "../utils/math";

import { getRegionGeometry } from "./regions";
import { allRegions, type PaymentRecord, type ScenarioDataset } from "./scenarios";

import type {
  AnalyticsAmountBasis,
  AnalyticsKpis,
  AnalyticsOverview,
  AnalyticsProvinceMetric,
  AnalyticsRankedRegion,
  AnalyticsRankingCriterion,
  AnalyticsRegionMetric,
  AnalyticsReportingMatrix,
  ReportingMatrixDetail,
  ReportingStatus,
  RevenueTarget
} from "../../types/analytics";
import type { LeagueItem, WatchlistItem } from "../../types/fiscal";
import type { ChoroplethResponse } from "../../types/geo";
import type { RevenueType } from "../../types/revenue";

export const REVENUE_TYPES: RevenueType[] = [
  { code: "setoran", name: "Setoran" },
  { code: "pbb_p2", name: "PBB-P2" },
  { code: "bphtb", name: "BPHTB" },
  { code: "pkb", name: "PKB" },
  { code: "bbnkb", name: "BBNKB" }
];

/** The national rule every mock payment was computed with. */
const SHARE_RATE = 0.15;
const TOP_LIMIT = 10;
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

// ── Periods ──────────────────────────────────────────────────────────────────

export function addPeriodMonths(period: string, offset: number): string {
  const [year, month] = period.split("-").map(Number);
  const index = year * 12 + month - 1 + offset;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((((index % 12) + 12) % 12) + 1).padStart(2, "0")}`;
}

function monthCount(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  return (toYear - fromYear) * 12 + toMonth - fromMonth + 1;
}

function listMonths(from: string, to: string): string[] {
  return Array.from({ length: Math.max(0, monthCount(from, to)) }, (_, index) => addPeriodMonths(from, index));
}

// ── Arithmetic (mock amounts are whole rupiah, so numbers are exact) ─────────

function sumKnown(values: Array<number | null>): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
}

function percentOf(value: number | null, base: number | null): number | null {
  return value === null || !base ? null : Number(((value / base) * 100).toFixed(2));
}

function percentChange(current: number | null, previous: number | null): number | null {
  return current === null || !previous ? null : Number((((current - previous) / previous) * 100).toFixed(2));
}

// ── Filters ──────────────────────────────────────────────────────────────────

export interface MockFilter {
  revenueTypes: string[];
  provinceIds: string[];
  publishedOnly?: boolean;
}

export interface MockOverviewParams extends MockFilter {
  period: string;
  from: string;
  to: string;
  amountBasis: AnalyticsAmountBasis;
  ranking: AnalyticsRankingCriterion;
}

function listOf(search: URLSearchParams, name: string): string[] {
  return search.getAll(name).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
}

export function parseFilter(search: URLSearchParams): MockFilter {
  return { revenueTypes: listOf(search, "revenueTypes"), provinceIds: listOf(search, "provinceIds") };
}

export function parseOverviewParams(search: URLSearchParams, dataset: ScenarioDataset): MockOverviewParams {
  const month = (name: string) => {
    const value = search.get(name);
    return value && PERIOD_PATTERN.test(value) ? value : undefined;
  };
  const period = month("period") ?? month("to") ?? dataset.defaultPeriod;
  const to = month("to") ?? period;
  const from = month("from") ?? addPeriodMonths(to, -11);
  return {
    ...parseFilter(search),
    period,
    from,
    to,
    amountBasis: (search.get("amountBasis") as AnalyticsAmountBasis | null) ?? "gross",
    ranking: (search.get("ranking") as AnalyticsRankingCriterion | null) ?? "total"
  };
}

// ── Regions, payments and targets ────────────────────────────────────────────

interface Regency {
  regionId: string;
  regionCode: string;
  regionName: string;
  provinceId?: string;
  provinceName?: string;
}

function regencies(provinceIds: string[]): Regency[] {
  return allRegions
    .filter((region) => region.level === "regency" && (provinceIds.length === 0 || provinceIds.includes(region.parentId ?? "")))
    .map((region) => {
      const province = allRegions.find((item) => item.id === region.parentId);
      return { regionId: region.id, regionCode: region.code, regionName: region.name, provinceId: province?.id, provinceName: province?.name };
    })
    .sort((left, right) => left.regionName.localeCompare(right.regionName, "id"));
}

const targetsStore = new Map<string, RevenueTarget>();
let targetSequence = 0;
let seeded = false;

const targetKey = (regionId: string, period: string, revenueType: string) => `${regionId}:${period}:${revenueType}`;

/** Targets for the two latest months of the scenario, at a fixed factor of the actual per region. */
function ensureSeeded(dataset: ScenarioDataset): void {
  if (seeded) return;
  seeded = true;
  const factors = [0.95, 1.05, 1.1, 0.9, 1.0, 1.2];
  const createdAt = "2025-01-15T08:00:00.000Z";
  regencies([]).forEach((regency, index) => {
    for (const period of [addPeriodMonths(dataset.defaultPeriod, -1), dataset.defaultPeriod]) {
      const actual = dataset.payments.find((record) => record.regionId === regency.regionId && record.period === period && record.revenueType === "setoran");
      if (!actual) continue;
      targetSequence += 1;
      const { regionId, regionName, provinceId, provinceName } = regency;
      targetsStore.set(targetKey(regionId, period, "setoran"), {
        id: `target-${targetSequence}`, regionId, regionName, regionLevel: 2, provinceId, provinceName, period, revenueType: "setoran",
        target: Math.round((actual.amount * factors[index % factors.length]) / 1_000_000) * 1_000_000,
        createdBy: "seed", updatedBy: "seed", createdAt, updatedAt: createdAt
      });
    }
  });
}

export function listTargets(
  dataset: ScenarioDataset,
  filters: MockFilter & { regionId?: string; period?: string; from?: string; to?: string }
): RevenueTarget[] {
  ensureSeeded(dataset);
  return [...targetsStore.values()]
    .filter((target) => !filters.regionId || target.regionId === filters.regionId)
    .filter((target) => !filters.period || target.period === filters.period)
    .filter((target) => (!filters.from || target.period >= filters.from) && (!filters.to || target.period <= filters.to))
    .filter((target) => filters.provinceIds.length === 0 || filters.provinceIds.includes(target.provinceId ?? ""))
    .filter((target) => filters.revenueTypes.length === 0 || filters.revenueTypes.includes(target.revenueType))
    .sort((left, right) => right.period.localeCompare(left.period) || left.regionName.localeCompare(right.regionName));
}

export type UpsertTargetResult = { ok: true; target: RevenueTarget } | { ok: false; status: 400 | 404; message: string };

/** Mirrors `registerTarget`: upsert on (region, period, type). */
export function upsertTarget(dataset: ScenarioDataset, input: unknown, userId: string): UpsertTargetResult {
  ensureSeeded(dataset);
  const body = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const period = String(body.period ?? "");
  const revenueType = String(body.revenueType ?? "setoran");
  const target = Number(body.target);
  if (!body.regionId || !PERIOD_PATTERN.test(period) || !Number.isFinite(target) || target < 0 || !REVENUE_TYPES.some((type) => type.code === revenueType)) {
    return { ok: false, status: 400, message: "Data target tidak valid." };
  }
  const regency = regencies([]).find((item) => item.regionId === body.regionId);
  if (!regency) return { ok: false, status: 404, message: "Wilayah tidak ditemukan." };
  const key = targetKey(regency.regionId, period, revenueType);
  const existing = targetsStore.get(key);
  const now = new Date().toISOString();
  if (!existing) targetSequence += 1;
  const { regionId, regionName, provinceId, provinceName } = regency;
  const saved: RevenueTarget = {
    id: existing?.id ?? `target-${targetSequence}`, regionId, regionName, regionLevel: 2, provinceId, provinceName, period, revenueType, target,
    createdBy: existing?.createdBy ?? userId, updatedBy: userId, createdAt: existing?.createdAt ?? now, updatedAt: now
  };
  targetsStore.set(key, saved);
  return { ok: true, target: saved };
}

/** Test helper: drop all targets so the next call re-seeds. */
export function resetTargetsStore(): void {
  targetsStore.clear();
  targetSequence = 0;
  seeded = false;
}

// ── Notes of the reporting matrix ────────────────────────────────────────────

export interface MockReportingNote {
  note: string;
  updatedBy: string;
  updatedAt: string;
}

const notesStore = new Map<string, MockReportingNote>();
const noteKey = (regionId: string, period: string) => `${regionId}:${period}`;

export function getReportingNote(regionId: string, period: string): MockReportingNote | null {
  return notesStore.get(noteKey(regionId, period)) ?? null;
}

export function upsertReportingNote(regionId: string, period: string, note: string, userId: string): MockReportingNote {
  const saved = { note, updatedBy: userId, updatedAt: new Date().toISOString() };
  notesStore.set(noteKey(regionId, period), saved);
  return saved;
}

/** Returns false when there was no note to delete. */
export function deleteReportingNote(regionId: string, period: string): boolean {
  return notesStore.delete(noteKey(regionId, period));
}

/** Test helper. */
export function resetNotesStore(): void {
  notesStore.clear();
}

// ── Sums per region and range ────────────────────────────────────────────────

interface Window {
  gross: number | null;
  share: number | null;
  net: number | null;
  target: number | null;
  /** The part of gross in the months and types that have a target. */
  targetedGross: number | null;
  reportedMonths: number;
  isPublished: boolean | null;
}

function windowOf(dataset: ScenarioDataset, regionId: string, from: string, to: string, filter: MockFilter): Window {
  ensureSeeded(dataset);
  const matches = (item: { regionId: string; period: string; revenueType: string }) =>
    item.regionId === regionId && item.period >= from && item.period <= to && (filter.revenueTypes.length === 0 || filter.revenueTypes.includes(item.revenueType));
  const records = dataset.payments.filter((record) => matches(record) && (!filter.publishedOnly || record.published));
  const targets = [...targetsStore.values()].filter(matches);
  const gross = sumKnown(records.map((record) => record.amount));
  const share = sumKnown(records.map((record) => Math.round(record.amount * SHARE_RATE)));
  const targeted = (record: PaymentRecord) => targets.some((target) => target.period === record.period && target.revenueType === record.revenueType);
  return {
    gross,
    share,
    net: gross === null || share === null ? null : gross - share,
    target: sumKnown(targets.map((target) => target.target)),
    targetedGross: sumKnown(records.filter(targeted).map((record) => record.amount)),
    reportedMonths: new Set(records.map((record) => record.period)).size,
    isPublished: records.length === 0 ? null : records.every((record) => record.published)
  };
}

function targetTotals(windows: Window[]) {
  const gross = sumKnown(windows.map((window) => window.targetedGross));
  const target = sumKnown(windows.map((window) => window.target));
  return { gross, target, variance: gross === null || target === null ? null : gross - target, achievementPercentage: percentOf(gross, target) };
}

function metricOf(regency: Regency, current: Window, previous: Window, basis: AnalyticsAmountBasis, expectedMonths: number): AnalyticsRegionMetric {
  const actual = current[basis];
  const variance = current.targetedGross === null || current.target === null ? null : current.targetedGross - current.target;
  return {
    ...regency,
    actual,
    grossAmount: current.gross,
    target: current.target,
    targetedGross: current.targetedGross,
    variance,
    achievementPercentage: percentOf(current.targetedGross, current.target),
    averageMonthly: actual === null ? null : Number((actual / current.reportedMonths).toFixed(2)),
    growthPercentage: percentChange(actual, previous[basis]),
    surplus: variance === null ? null : Math.max(variance, 0),
    deficit: variance === null ? null : Math.min(variance, 0),
    reportedMonths: current.reportedMonths,
    expectedMonths
  };
}

const RANKING_VALUES: Record<AnalyticsRankingCriterion, (metric: AnalyticsRegionMetric) => number | null> = {
  total: (metric) => metric.actual,
  monthly_average: (metric) => metric.averageMonthly,
  target_achievement: (metric) => metric.achievementPercentage,
  growth: (metric) => metric.growthPercentage,
  surplus: (metric) => metric.surplus || null,
  deficit: (metric) => metric.deficit || null
};

function rank(metrics: AnalyticsRegionMetric[], criterion: AnalyticsRankingCriterion, worstFirst = false): AnalyticsRankedRegion[] {
  const ascending = (criterion === "deficit") !== worstFirst;
  return metrics
    .flatMap((metric) => {
      const rankingValue = RANKING_VALUES[criterion](metric);
      return rankingValue === null ? [] : [{ ...metric, rankingValue }];
    })
    .sort((left, right) => (ascending ? left.rankingValue - right.rankingValue : right.rankingValue - left.rankingValue) || left.regionName.localeCompare(right.regionName, "id"))
    .map((metric, _index, sorted) => ({ ...metric, rank: sorted.findIndex((other) => other.rankingValue === metric.rankingValue) + 1 }));
}

function reportingStatus(period: string, reported: boolean, now: Date): ReportingStatus {
  if (reported) return "reported";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
  if (period > today.slice(0, 7)) return "pending";
  if (period === today.slice(0, 7)) return Number(today.slice(8)) > 15 ? "delayed" : "pending";
  return "missing";
}

// ── Endpoints ────────────────────────────────────────────────────────────────

/** Months with data, newest first (`GET /geo/periods`). */
export function buildPeriods(dataset: ScenarioDataset, publishedOnly = false): string[] {
  return [...new Set(dataset.payments.filter((record) => !publishedOnly || record.published).map((record) => record.period))].sort().reverse();
}

function centroidOf(coordinates: number[][][]): [number, number] {
  const points = coordinates[0];
  return [points.reduce((sum, [lng]) => sum + lng, 0) / points.length, points.reduce((sum, [, lat]) => sum + lat, 0) / points.length];
}

/** `GET /geo/choropleth` for kabupaten/kota. */
export function buildChoropleth(dataset: ScenarioDataset, period: string, filter: MockFilter, isPublic: boolean, scenario: string): ChoroplethResponse {
  const visible = { ...filter, publishedOnly: isPublic };
  const rows = regencies(filter.provinceIds).map((regency) => ({ regency, window: windowOf(dataset, regency.regionId, period, period, visible) }));
  const amounts = rows.flatMap(({ window }) => (window.gross ? [window.gross] : []));
  const edges = buildQuantileLegend(amounts);
  const labels = edges.map((_, index) => `Kelas ${index + 1}`);
  const warnings = [...(dataset.warnings ?? [])];
  const features = rows.flatMap(({ regency, window }): ChoroplethResponse["features"] => {
    const geometry = getRegionGeometry(regency.regionId)?.geometry;
    if (!geometry) {
      warnings.push(`${regency.regionName} tidak memiliki boundary, data tidak tampil di peta.`);
      return [];
    }
    const classIndex = window.gross === null ? null : classifyQuantile(window.gross, edges);
    return [{
      type: "Feature",
      id: regency.regionId,
      geometry,
      properties: {
        regionId: regency.regionId,
        code: regency.regionCode,
        name: regency.regionName,
        centroid: centroidOf(geometry.coordinates),
        reported: window.gross !== null,
        classIndex,
        classLabel: classIndex === null ? "Belum lapor" : `Kelas ${classIndex + 1}`,
        ...(isPublic ? {} : { isPublished: window.isPublished, value: window.gross, shareAmount: window.share, netAmount: window.net })
      }
    }];
  });
  const total = (field: "gross" | "share" | "net") => sumKnown(rows.map(({ window }) => window[field]));
  return {
    type: "FeatureCollection",
    features,
    metadata: {
      period,
      level: 2,
      public: isPublic,
      warnings,
      scenario,
      totals: {
        reportedRegencies: rows.filter(({ window }) => window.gross !== null).length,
        expectedRegencies: rows.length,
        ...(isPublic ? {} : { unpublishedRegions: rows.filter(({ window }) => window.isPublished === false).length, gross: total("gross"), share: total("share"), net: total("net") })
      },
      legend: {
        method: "quantile",
        bins: isPublic ? [] : edges,
        labels,
        ranges: labels.map((label, index) => (isPublic ? { label } : { min: index === 0 ? Math.min(...amounts) : edges[index - 1], max: edges[index], label }))
      }
    }
  };
}

function buildMatrix(dataset: ScenarioDataset, regions: Regency[], params: MockOverviewParams, now: Date): AnalyticsReportingMatrix {
  const periods = listMonths(params.from, params.to);
  return {
    periods,
    regions: regions.map(({ regionId, regionName, provinceName }) => ({
      regionId,
      regionName,
      provinceName,
      months: periods.map((period) => {
        const window = windowOf(dataset, regionId, period, period, params);
        return {
          period,
          status: reportingStatus(period, window.gross !== null, now),
          actual: window[params.amountBasis],
          hasValidationWarnings: false,
          isPublished: window.isPublished ?? undefined,
          hasNote: notesStore.has(noteKey(regionId, period))
        };
      })
    }))
  };
}

/** `GET /analytics/overview`. */
export function buildAnalyticsOverview(dataset: ScenarioDataset, params: MockOverviewParams, now: Date = new Date()): AnalyticsOverview {
  const regions = regencies(params.provinceIds);
  const basis = params.amountBasis;
  const at = (from: string, to: string = from) => regions.map((regency) => windowOf(dataset, regency.regionId, from, to, params));
  const total = (windows: Window[], field: "gross" | "share" | "net") => sumKnown(windows.map((window) => window[field]));
  const months = monthCount(params.from, params.to);
  const lastYear = addPeriodMonths(params.period, -12);
  const january = `${params.period.slice(0, 4)}-01`;

  const current = at(params.period);
  const previousMonth = at(addPeriodMonths(params.period, -1));
  const previousYear = at(lastYear);
  const range = at(params.from, params.to);
  const previousRange = at(addPeriodMonths(params.from, -months), addPeriodMonths(params.to, -months));
  const targets = targetTotals(current);
  const yearTargets = targetTotals(at(january, params.period));
  const rangeMetrics = regions.map((regency, index) => metricOf(regency, range[index], previousRange[index], basis, months));
  const reported = current.filter((window) => window.gross !== null);

  const outlierRegions: AnalyticsKpis["outlierRegions"] = regions
    .flatMap((regency, index) => {
      const [actual, previousActual] = [current[index][basis], previousMonth[index][basis]];
      const growthPercentage = percentChange(actual, previousActual);
      if (actual === null || previousActual === null || growthPercentage === null) return [];
      return [{ regionId: regency.regionId, regionName: regency.regionName, provinceName: regency.provinceName, actual, previousActual, growthPercentage, direction: (actual > previousActual ? "up" : actual < previousActual ? "down" : "flat") as "up" | "down" | "flat" }];
    })
    .sort((left, right) => Math.abs(right.growthPercentage) - Math.abs(left.growthPercentage))
    .slice(0, TOP_LIMIT);

  const provinceIds = [...new Set(regions.map((regency) => regency.provinceId))];
  const crossProvinceComparison = provinceIds
    .map((provinceId): AnalyticsProvinceMetric => {
      const members = regions.flatMap((regency, index) => (regency.provinceId === provinceId ? [index] : []));
      const windows = members.map((index) => current[index]);
      const provinceTargets = targetTotals(windows);
      const reportedRegencies = windows.filter((window) => window.gross !== null).length;
      return {
        provinceId,
        provinceName: regions[members[0]].provinceName ?? "Provinsi tidak diketahui",
        actual: total(windows, basis),
        grossAmount: total(windows, "gross"),
        shareAmount: total(windows, "share"),
        netAmount: total(windows, "net"),
        target: provinceTargets.target,
        variance: provinceTargets.variance,
        achievementPercentage: provinceTargets.achievementPercentage,
        growthPercentage: percentChange(total(windows, basis), total(members.map((index) => previousYear[index]), basis)),
        expectedRegencies: members.length,
        reportedRegencies,
        coveragePercentage: percentOf(reportedRegencies, members.length) ?? 0
      };
    })
    .sort((left, right) => left.provinceName.localeCompare(right.provinceName, "id"));

  return {
    filters: { ...params, rankingCriterion: params.ranking },
    kpis: {
      nationalTotal: total(current, basis),
      grossTotal: total(current, "gross"),
      shareTotal: total(current, "share"),
      netTotal: total(current, "net"),
      momGrowth: percentChange(total(current, basis), total(previousMonth, basis)),
      reportingCoverage: percentOf(reported.length, regions.length) ?? 0,
      reportingExpected: regions.length,
      reportingSubmitted: reported.length,
      unpublishedRegencies: reported.filter((window) => window.isPublished === false).length,
      outlierRegions
    },
    yearToDate: { from: january, to: params.period, totalActual: yearTargets.gross, totalTarget: yearTargets.target, achievementPercentage: yearTargets.achievementPercentage },
    monthlyTrend: listMonths(params.from, params.to).map((period) => {
      const windows = at(period);
      const monthTargets = targetTotals(windows);
      return { period, actual: total(windows, basis), target: monthTargets.target, targetedGross: monthTargets.gross, variance: monthTargets.variance, reportedRegencies: windows.filter((window) => window.gross !== null).length };
    }),
    topRegions: rank(rangeMetrics, params.ranking).slice(0, TOP_LIMIT),
    bottomRegions: rank(rangeMetrics, params.ranking, true).slice(0, TOP_LIMIT),
    targetVsActual: {
      period: params.period,
      totalActual: targets.gross,
      totalTarget: targets.target,
      variance: targets.variance,
      achievementPercentage: targets.achievementPercentage,
      regions: regions
        .map((regency, index) => metricOf(regency, current[index], previousYear[index], basis, 1))
        .sort((left, right) => (right.grossAmount ?? -1) - (left.grossAmount ?? -1) || left.regionName.localeCompare(right.regionName, "id"))
    },
    crossProvinceComparison,
    yoyComparison: {
      period: params.period,
      comparisonPeriod: lastYear,
      currentTotal: total(current, basis),
      previousTotal: total(previousYear, basis),
      growthPercentage: percentChange(total(current, basis), total(previousYear, basis))
    },
    reportingMatrix: buildMatrix(dataset, regions, params, now)
  };
}

/** `GET /analytics/reporting-matrix/:regionId/:period`; null for an unknown region. */
export function buildReportingDetail(dataset: ScenarioDataset, regionId: string, period: string, revenueTypes: string[] = [], now: Date = new Date()): ReportingMatrixDetail | null {
  if (!regencies([]).some((regency) => regency.regionId === regionId)) return null;
  const window = windowOf(dataset, regionId, period, period, { revenueTypes, provinceIds: [] });
  return {
    status: reportingStatus(period, window.gross !== null, now),
    grossAmount: window.gross,
    shareAmount: window.share,
    netAmount: window.net,
    targetAmount: window.target,
    isPublished: window.isPublished ?? undefined,
    importMetadata: window.gross === null ? null : { filename: "laporan-demo.xlsx", importedBy: "Budi Santoso", importedAt: "2025-09-01T02:00:00.000Z" },
    validationFindings: [],
    note: getReportingNote(regionId, period)
  };
}

/** `GET /defisitwatch/watchlist`: the month against the average of the six before it. */
export function buildWatchlist(dataset: ScenarioDataset, period: string, filter: MockFilter): WatchlistItem[] {
  return regencies([])
    .map((regency): WatchlistItem => {
      const base = { regionId: regency.regionId, regionName: regency.regionName };
      const amount = windowOf(dataset, regency.regionId, period, period, filter).gross;
      const history = windowOf(dataset, regency.regionId, addPeriodMonths(period, -6), addPeriodMonths(period, -1), filter);
      if (amount === null) return { ...base, irf: null, category: "unreported", topReason: "Belum lapor pada periode ini" };
      const average = history.gross === null ? null : history.gross / history.reportedMonths;
      const reasons: string[] = [];
      let irf = 0;
      if (amount === 0) [irf, reasons[0]] = [60, "Melaporkan Rp 0 pada periode ini"];
      else if (average && amount < average * 0.5) [irf, reasons[0]] = [40, "Setoran turun >50% dibanding rata-rata"];
      else if (average && amount < average * 0.8) [irf, reasons[0]] = [20, "Setoran turun >20% dibanding rata-rata"];
      if (history.reportedMonths < 2) {
        irf += 20;
        reasons.push("Riwayat setoran tidak konsisten");
      }
      return { ...base, irf, category: irf >= 50 ? "red" : irf >= 25 ? "orange" : "green", topReason: reasons[0] ?? "Normal" };
    })
    .sort((left, right) => (right.irf ?? -1) - (left.irf ?? -1) || left.regionName.localeCompare(right.regionName, "id"));
}

/** `GET /rankfin/league`: the last three months, scored against the best region. */
export function buildLeague(dataset: ScenarioDataset, period: string, filter: MockFilter): LeagueItem[] {
  const ranked = regencies([])
    .map((regency) => ({ regency, window: windowOf(dataset, regency.regionId, addPeriodMonths(period, -2), period, filter) }))
    .filter(({ window }) => window.gross !== null)
    .sort((left, right) => right.window.gross! - left.window.gross!);
  const best = ranked[0]?.window.gross ?? 0;
  return ranked.map(({ regency, window }, index) => {
    const score = best > 0 ? Math.round((window.gross! / best) * 1000) : 0;
    return {
      regionId: regency.regionId,
      regionName: regency.regionName,
      score,
      tier: index < ranked.length * 0.1 ? "gold" : index < ranked.length * 0.3 ? "silver" : "bronze",
      rank: index + 1,
      badges: [...(window.reportedMonths >= 3 ? ["Konsisten"] : []), ...(index === 0 ? ["Terbaik Nasional"] : []), ...(score >= 900 ? ["Top Performer"] : [])]
    };
  });
}
