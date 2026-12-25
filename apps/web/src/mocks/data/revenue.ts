/**
 * MSW counterpart of the server's read model (`revenue-read-model.ts`): every
 * revenue endpoint of the mock is computed from the same payments and targets,
 * with the same rules. Null means "not reported", never zero.
 */
import { parseComparisonMode } from "../../lib/comparison";
import { buildQuantileLegend, classifyQuantile } from "../utils/math";

import { anomalyOf, compareSeries, comparisonWindows, projectYear } from "./analysis";
import { getRegionGeometry, provinceRegions, type RegionGeoFeature } from "./regions";
import { allRegions, type PaymentRecord, type ScenarioDataset } from "./scenarios";

import type {
  AnalyticsAmountBasis,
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
import type { ComparisonMode } from "../../types/comparison";
import type { LeagueItem, WatchlistItem } from "../../types/fiscal";
import type { Forecast } from "../../types/forecast";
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
  comparison?: ComparisonMode;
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
  return { revenueTypes: listOf(search, "revenueTypes"), provinceIds: listOf(search, "provinceIds"), comparison: parseComparisonMode(search.get("cmp")) ?? undefined };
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

/** Amounts by month; a month without a report is not there. */
function seriesOf(dataset: ScenarioDataset, regionId: string, filter: MockFilter, basis: AnalyticsAmountBasis = "gross"): Map<string, number> {
  const periods = new Set(dataset.payments.filter((record) => record.regionId === regionId).map((record) => record.period));
  return new Map([...periods].flatMap((period) => {
    const amount = windowOf(dataset, regionId, period, period, filter)[basis];
    return amount === null ? [] : [[period, amount] as const];
  }));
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
/** Something to draw for a province: its kabupaten/kota side by side. */
function provinceGeometry(members: Regency[]): RegionGeoFeature["geometry"] | GeoJSON.MultiPolygon | undefined {
  const parts = members.flatMap((member) => getRegionGeometry(member.regionId)?.geometry.coordinates ?? []);
  return parts.length === 0 ? undefined : { type: "MultiPolygon", coordinates: parts.map((ring) => [ring]) };
}

/** `GET /geo/boundaries`. */
export function buildBoundaries(level: 1 | 2, parent?: string): Record<string, GeoJSON.Geometry> {
  const members = regencies(parent ? [parent] : []);
  const shapes = level === 2
    ? members.map((member) => [member.regionId, getRegionGeometry(member.regionId)?.geometry] as const)
    : provinceRegions.map((province) => [province.id, provinceGeometry(members.filter((member) => member.provinceId === province.id))] as const);
  return Object.fromEntries(shapes.flatMap(([id, geometry]) => (geometry ? [[id, geometry]] : [])));
}

export function buildChoropleth(dataset: ScenarioDataset, period: string, filter: MockFilter, isPublic: boolean, { level = 2, parent }: { level?: 1 | 2; parent?: string } = {}): ChoroplethResponse {
  const visible = { ...filter, ...(parent ? { provinceIds: [parent] } : {}), publishedOnly: isPublic };
  const members = regencies(visible.provinceIds);
  const groups = level === 2
    ? members.map((regency) => ({ regency, members: [regency] }))
    : provinceRegions
      .map((province) => ({ regency: { regionId: province.id, regionCode: province.code, regionName: province.name }, members: members.filter((member) => member.provinceId === province.id) }))
      .filter((group) => group.members.length > 0);
  const sums = (windows: Window[]) => ({
    gross: sumKnown(windows.map((window) => window.gross)), share: sumKnown(windows.map((window) => window.share)), net: sumKnown(windows.map((window) => window.net)),
    isPublished: windows.every((window) => window.isPublished === null) ? null : windows.every((window) => window.isPublished !== false)
  });
  const windowFor = (regency: Regency) => windowOf(dataset, regency.regionId, period, period, visible);
  const rows = members.map((regency) => ({ regency, window: windowFor(regency) }));
  const shown = groups.map((group) => ({ ...group, parts: group.members.map(windowFor) })).map((group) => ({ ...group, window: sums(group.parts) }));
  const windows = filter.comparison && !isPublic ? comparisonWindows(period, filter.comparison, addPeriodMonths) : null;
  const change = (regions: Regency[]) => compareSeries(regions.map((regency) => seriesOf(dataset, regency.regionId, visible)), windows!, addPeriodMonths);
  const amounts = shown.flatMap(({ window }) => (window.gross ? [window.gross] : []));
  const edges = buildQuantileLegend(amounts);
  const labels = edges.map((_, index) => `Kelas ${index + 1}`);
  const features = shown.flatMap(({ regency, members: own, parts, window }): ChoroplethResponse["features"] => {
    const geometry = level === 1 ? provinceGeometry(own) : getRegionGeometry(regency.regionId)?.geometry;
    if (!geometry) return [];
    const classIndex = window.gross === null ? null : window.gross === 0 && !isPublic ? -1 : classifyQuantile(window.gross, edges);
    const anomaly = level === 2 && !isPublic ? anomalyOf(seriesOf(dataset, regency.regionId, visible), period, addPeriodMonths) : null;
    return [{
      type: "Feature",
      id: regency.regionId,
      // Every boundary of the server is a MultiPolygon.
      geometry: geometry.type === "MultiPolygon" ? geometry : { type: "MultiPolygon", coordinates: [geometry.coordinates] },
      properties: {
        regionId: regency.regionId,
        code: regency.regionCode,
        name: regency.regionName,
        centroid: centroidOf(geometry.type === "MultiPolygon" ? geometry.coordinates[0] : geometry.coordinates),
        reported: window.gross !== null,
        ...(level === 1 ? { reportedRegencies: parts.filter((part) => part.gross !== null).length, expectedRegencies: parts.length } : {}),
        classIndex,
        classLabel: classIndex === null ? "Belum lapor" : classIndex === -1 ? "Rp 0" : `Kelas ${classIndex + 1}`,
        ...(isPublic ? {} : { isPublished: window.isPublished, value: window.gross, shareAmount: window.share, netAmount: window.net }),
        ...(windows ? { comparison: change(own) } : {}),
        ...(anomaly ? { anomaly } : {})
      }
    }];
  });
  const total = (field: "gross" | "share" | "net") => sumKnown(rows.map(({ window }) => window[field]));
  return {
    type: "FeatureCollection",
    features,
    metadata: {
      period,
      level,
      ...(parent ? { parent: { id: parent, name: provinceRegions.find((province) => province.id === parent)?.name ?? parent } } : {}),
      ...(windows ? { comparison: { mode: filter.comparison!, ...windows, total: change(members) } } : {}),
      public: isPublic,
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

/** `GET /analytics/reporting-matrix`. */
export function buildMatrix(dataset: ScenarioDataset, params: MockOverviewParams, now: Date = new Date()): AnalyticsReportingMatrix {
  ensureSeeded(dataset);
  const regions = regencies(params.provinceIds);
  const periods = listMonths(params.from, params.to);
  const rows = regions.flatMap(({ regionId }) => periods.map((period) => reportingStatus(period, windowOf(dataset, regionId, period, period, params).gross !== null, now)));
  const count = (status: ReportingStatus) => rows.filter((row) => row === status).length;
  const counts = { reported: count("reported"), missing: count("missing"), delayed: count("delayed"), pending: count("pending") };
  return {
    periods,
    summary: { ...counts, expected: rows.length, coveragePercentage: percentOf(counts.reported, rows.length) ?? 0 },
    regions: regions.map(({ regionId, regionName, provinceId, provinceName }) => ({
      regionId,
      regionName,
      provinceId: provinceId ?? null,
      provinceName,
      total: windowOf(dataset, regionId, params.from, params.to, params)[params.amountBasis],
      months: periods.map((period) => {
        const window = windowOf(dataset, regionId, period, period, params);
        return {
          period,
          status: reportingStatus(period, window.gross !== null, now),
          actual: window[params.amountBasis],
          grossAmount: window.gross,
          shareAmount: window.share,
          netAmount: window.net,
          target: window.target,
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
  const january = `${params.period.slice(0, 4)}-01`;

  const range = at(params.from, params.to);
  const previousRange = at(addPeriodMonths(params.from, -months), addPeriodMonths(params.to, -months));
  const targets = targetTotals(range);
  const yearTargets = targetTotals(at(january, params.period));
  const rangeMetrics = regions.map((regency, index) => metricOf(regency, range[index], previousRange[index], basis, months));
  const submitted = range.reduce((sum, window) => sum + window.reportedMonths, 0);

  const mode = params.comparison ?? "yoy";
  const windows = comparisonWindows(params.period, mode, addPeriodMonths);
  const series = regions.map((regency) => seriesOf(dataset, regency.regionId, params, basis));
  const change = (indexes: number[], within = windows) => compareSeries(indexes.map((index) => series[index]), within, addPeriodMonths);
  const everyone = regions.map((_, index) => index);

  const provinceIds = [...new Set(regions.map((regency) => regency.provinceId))];
  const crossProvinceComparison = provinceIds
    .map((provinceId): AnalyticsProvinceMetric => {
      const members = regions.flatMap((regency, index) => (regency.provinceId === provinceId ? [index] : []));
      const own = members.map((index) => range[index]);
      const provinceTargets = targetTotals(own);
      const [expectedReports, submittedReports] = [own.length * months, own.reduce((sum, window) => sum + window.reportedMonths, 0)];
      return {
        provinceId,
        provinceName: regions[members[0]].provinceName ?? "Provinsi tidak diketahui",
        actual: total(own, basis),
        grossAmount: total(own, "gross"),
        shareAmount: total(own, "share"),
        netAmount: total(own, "net"),
        target: provinceTargets.target,
        variance: provinceTargets.variance,
        achievementPercentage: provinceTargets.achievementPercentage,
        comparison: change(members),
        expectedReports,
        submittedReports,
        coveragePercentage: percentOf(submittedReports, expectedReports) ?? 0
      };
    })
    .sort((left, right) => left.provinceName.localeCompare(right.provinceName, "id"));

  const notReported = buildMatrix(dataset, params, now).summary;
  return {
    filters: { period: params.period, from: params.from, to: params.to, provinceIds: params.provinceIds, revenueTypes: params.revenueTypes, amountBasis: params.amountBasis, rankingCriterion: params.ranking },
    kpis: {
      nationalTotal: total(range, basis),
      grossTotal: total(range, "gross"),
      shareTotal: total(range, "share"),
      netTotal: total(range, "net"),
      momGrowth: change(everyone, comparisonWindows(params.period, "mom", addPeriodMonths)).percentage,
      reportingCoverage: percentOf(submitted, regions.length * months) ?? 0,
      reportingExpected: regions.length * months,
      reportingSubmitted: submitted,
      reportsMissing: notReported.missing,
      reportsDelayed: notReported.delayed,
      reportsPending: notReported.pending,
      unpublishedRegencies: range.filter((window) => window.isPublished === false).length
    },
    yearToDate: { from: january, to: params.period, totalActual: yearTargets.gross, totalTarget: yearTargets.target, achievementPercentage: yearTargets.achievementPercentage },
    monthlyTrend: listMonths(params.from, params.to).map((period) => {
      const windows = at(period);
      const monthTargets = targetTotals(windows);
      const soFar = at(params.from, period);
      return { period, actual: total(windows, basis), cumulative: { actual: dataset.payments.some((record) => record.period >= period && record.period <= params.to) ? total(soFar, basis) : null, target: targetTotals(soFar).target, targetedGross: dataset.payments.some((record) => record.period >= period && record.period <= params.to) ? targetTotals(soFar).gross : null }, target: monthTargets.target, targetedGross: monthTargets.gross, variance: monthTargets.variance, reportedRegencies: windows.filter((window) => window.gross !== null).length };
    }),
    topRegions: rank(rangeMetrics, params.ranking).slice(0, TOP_LIMIT),
    bottomRegions: rank(rangeMetrics, params.ranking, true).slice(0, TOP_LIMIT),
    targetVsActual: {
      from: params.from,
      to: params.to,
      totalActual: targets.gross,
      totalTarget: targets.target,
      variance: targets.variance,
      achievementPercentage: targets.achievementPercentage,
      regions: regions
        .map((regency, index) => metricOf(regency, range[index], previousRange[index], basis, months))
        .sort((left, right) => (right.grossAmount ?? -1) - (left.grossAmount ?? -1) || left.regionName.localeCompare(right.regionName, "id"))
    },
    crossProvinceComparison,
    comparison: {
      mode,
      ...windows,
      total: change(everyone),
      regions: regions.map(({ regionId, regionName, provinceId, provinceName }, index) => ({ regionId, regionName, provinceId, provinceName, ...change([index]) }))
    },
    anomalies: regions
      .flatMap(({ regionId, regionName, provinceId, provinceName }, index) => {
        const anomaly = anomalyOf(series[index], params.period, addPeriodMonths);
        return anomaly ? [{ regionId, regionName, provinceId, provinceName, ...anomaly }] : [];
      })
      .sort((left, right) => Math.abs(right.score) - Math.abs(left.score))
  };
}

/** `GET /analytics/forecast`. */
export function buildForecast(dataset: ScenarioDataset, period: string, filter: MockFilter): Forecast {
  const year = period.slice(0, 4);
  ensureSeeded(dataset);
  const targetsOf = (regionId: string) => [...targetsStore.values()].filter((target) => target.regionId === regionId && target.period.startsWith(year) && (filter.revenueTypes.length === 0 || filter.revenueTypes.includes(target.revenueType)));
  const all = regencies(filter.provinceIds);
  const regions = all.flatMap(({ regionId, regionName, provinceId, provinceName }) => {
    const targets = targetsOf(regionId);
    if (targets.length === 0) return [];
    const target = new Set(targets.map((item) => item.period)).size === 12 ? sumKnown(targets.map((item) => item.target)) : null;
    return [{ regionId, regionName, provinceId: provinceId ?? null, provinceName: provinceName ?? null, target, ...projectYear(seriesOf(dataset, regionId, filter), period, target) }];
  });
  const projected = regions.filter((region) => region.projected !== null);
  const [sum, target] = [sumKnown(projected.map((region) => region.projected)), sumKnown(projected.map((region) => region.target))];
  return { period, regions, withoutTarget: all.length - regions.length, total: sum === null || target === null ? null : { regions: projected.length, projected: sum, target, achievementPercentage: percentOf(sum, target) } };
}

/** `GET /analytics/reporting-matrix/:regionId/:period`; null for an unknown region. */
export function buildReportingDetail(dataset: ScenarioDataset, regionId: string, period: string, revenueTypes: string[] = [], now: Date = new Date()): ReportingMatrixDetail | null {
  const regency = regencies([]).find((item) => item.regionId === regionId);
  if (!regency) return null;
  const window = windowOf(dataset, regionId, period, period, { revenueTypes, provinceIds: [] });
  return {
    regionId,
    regionName: regency.regionName,
    provinceId: regency.provinceId ?? null,
    provinceName: regency.provinceName ?? null,
    period,
    bpsCode: allRegions.find((region) => region.id === regionId)?.code,
    status: reportingStatus(period, window.gross !== null, now),
    grossAmount: window.gross,
    shareAmount: window.share,
    netAmount: window.net,
    targetAmount: window.target,
    isPublished: window.isPublished ?? undefined,
    importMetadata: window.gross === null ? null : { uploadId: "mock-upload-1", filename: "laporan-demo.xlsx", importedBy: "Budi Santoso", importedAt: "2025-09-01T02:00:00.000Z" },
    validationFindings: [],
    note: getReportingNote(regionId, period)
  };
}

/** `GET /defisitwatch/watchlist`: the month against the average of the six before it. */
export function buildWatchlist(dataset: ScenarioDataset, period: string, filter: MockFilter): WatchlistItem[] {
  return regencies(filter.provinceIds)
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
  const ranked = regencies(filter.provinceIds)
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
