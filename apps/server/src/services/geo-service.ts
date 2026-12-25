import { loadEnv } from '../config/env';
import { getPgPool } from '../db/postgres';
import { getCached } from '../db/redis';
import { AppError } from '../utils/app-error';
import { logger } from '../utils/logger';
import { dbQueryDuration } from '../utils/metrics';
import { sumAmounts, toAmount } from '../utils/money';

import { anomalyRange, findAnomaly } from './anomaly-service';
import { compare, comparisonWindows } from './comparison-service';
import { SqlParams, fetchRegionSeries, filterKey, monthlyRevenueSql, regionConditionSql, type RegionSeries, type RevenueFilter } from './revenue-read-model';

import type { Geometry } from 'geojson';
import type { Anomaly } from '../types/anomaly';
import type { ComparisonMode } from '../types/comparison';
import type {
  ChoroplethFeature,
  ChoroplethResponse,
  LegendDefinition,
  LegendRange,
  QuantileBin,
} from '../types/geo';

export function buildQuantileBins(sortedTotals: number[]): QuantileBin[] {
  if (!sortedTotals.length) return [];

  const quantile = (q: number) => {
    const position = (sortedTotals.length - 1) * q;
    const base = Math.floor(position);
    const rest = position - base;
    if (sortedTotals[base + 1] !== undefined) {
      return sortedTotals[base] + rest * (sortedTotals[base + 1] - sortedTotals[base]);
    }
    return sortedTotals[base] ?? 0;
  };

  const quantileValues = [0.2, 0.4, 0.6, 0.8].map((q) => quantile(q));
  const maxValue = sortedTotals[sortedTotals.length - 1] ?? 0;
  const boundaries = [...quantileValues, maxValue];

  return boundaries.map((value, index) => ({
    index,
    min: index === 0 ? sortedTotals[0] ?? 0 : boundaries[index - 1],
    max: value,
    label: `Kelas ${index + 1}`,
  }));
}

export function resolveQuantileIndex(value: number, bins: QuantileBin[]): number {
  if (!bins.length) return 0;
  for (let i = 0; i < bins.length; i++) {
    if (value <= bins[i].max) return bins[i].index;
  }
  return bins[bins.length - 1]?.index ?? 0;
}

/** A reported zero. The groups are made from amounts above it, so it belongs to none of them. */
export const ZERO_CLASS = -1;
/** The class of a region on a map; null when it did not report. */
export function mapClass(amount: number | null, bins: QuantileBin[]): number | null {
  if (amount === null) return null;
  return amount === 0 ? ZERO_CLASS : resolveQuantileIndex(amount, bins);
}

export interface ChoroplethOptions {
  /** Leave out every rupiah figure. */
  publicMode?: boolean;
  /** 2 (kabupaten/kota, default) or 1 (provinces, each the sum of its kabupaten/kota). */
  level?: 1 | 2;
  parent?: string;
  /** Adds the change against an earlier period; never in public mode, where amounts are left out. */
  comparison?: ComparisonMode;
  /** Leave out the boundaries, for callers that have them from `getBoundaries`. */
  withoutGeometry?: boolean;
  filter?: RevenueFilter;
}

interface ChoroplethRow {
  id: string;
  code: string;
  name: string;
  geometry: Geometry | null;
  centroid: { coordinates: [number, number] };
  gross: string | null;
  share: string | null;
  net: string | null;
  is_published: boolean | null;
  reported: number;
  expected: number;
}

export const NOT_REPORTED_LABEL = 'Belum lapor';

const withParent = ({ filter, parent }: ChoroplethOptions): RevenueFilter => ({ ...filter, ...(parent ? { provinceIds: [parent] } : {}) });

/** The province to zoom into. Anything else gives nothing to show, which would look like a month without reports. */
async function findParent(id: string): Promise<{ id: string; name: string }> {
  const { rows } = await getPgPool().query<{ id: string; name: string }>('SELECT id::text, name FROM regions WHERE id = $1 AND level = 1', [id]);
  if (!rows[0]) throw new AppError('Provinsi tidak ditemukan', 404);
  return rows[0];
}

/** The change of every shown region, by its id, and of all together. */
async function loadComparison(period: string, level: 1 | 2, mode: ComparisonMode, filter: RevenueFilter) {
  const windows = comparisonWindows(period, mode);
  const series = await fetchRegionSeries(filter, [windows.current, windows.previous]);
  const groups = new Map<string, RegionSeries[]>();
  for (const region of series) {
    const id = level === 1 ? region.provinceId : region.regionId;
    if (id) groups.set(id, [...(groups.get(id) ?? []), region]);
  }
  return {
    byRegion: new Map([...groups].map(([id, members]) => [id, compare(members, windows, 'gross')])),
    summary: { mode, ...windows, total: compare(series, windows, 'gross') },
  };
}

async function loadAnomalies(period: string, filter: RevenueFilter): Promise<Map<string, Anomaly>> {
  const series = await fetchRegionSeries(filter, [anomalyRange(period)]);
  return new Map(series.flatMap((region) => {
    const anomaly = findAnomaly(region, period);
    return anomaly ? [[region.regionId, anomaly] as const] : [];
  }));
}

async function queryChoropleth(period: string, level: 1 | 2, options: ChoroplethOptions): Promise<ChoroplethRow[]> {
  const params = new SqlParams();
  const filter = withParent(options);
  const { rows } = await getPgPool().query<ChoroplethRow>(
    `WITH revenue AS (
       SELECT ${level === 1 ? 'r.parent_id' : 'r.id'} AS id,
              SUM(m.gross_amount) AS gross, SUM(m.share_amount) AS share, SUM(m.net_amount) AS net,
              BOOL_AND(m.is_published) AS is_published, COUNT(m.region_id)::int AS reported, COUNT(*)::int AS expected
         FROM regions r
         LEFT JOIN ${monthlyRevenueSql(params, filter, [{ from: period, to: period }])} m ON m.region_id = r.id
        WHERE ${regionConditionSql(params, filter)}
        GROUP BY 1)
     SELECT region.id::text, region.code_bps AS code, region.name,
            ${options.withoutGeometry ? 'NULL::json' : 'ST_AsGeoJSON(region.geom, 4)::json'} AS geometry,
            ST_AsGeoJSON(ST_PointOnSurface(region.geom), 4)::json AS centroid,
            revenue.gross, revenue.share, revenue.net, revenue.is_published, revenue.reported, revenue.expected
       FROM revenue JOIN regions region ON region.id = revenue.id
      ORDER BY region.name, region.code_bps`,
    params.values,
  );
  return rows;
}

export async function buildChoropleth(period: string, options: ChoroplethOptions = {}): Promise<ChoroplethResponse> {
  const level = options.level ?? 2;
  const cacheKey = [
    'geo:choropleth', period, level, options.parent ?? 'all', filterKey(options.filter ?? {}), options.publicMode ? 'public' : 'full', options.comparison ?? 'alone', options.withoutGeometry ? 'figures' : 'shapes',
  ].join(':');

  return getCached<ChoroplethResponse>(
    cacheKey,
    async () => {
      const queryStart = Date.now();
      const parent = options.parent ? await findParent(options.parent) : undefined;
      const [rows, comparison, anomalies] = await Promise.all([
        queryChoropleth(period, level, options),
        options.comparison && !options.publicMode ? loadComparison(period, level, options.comparison, withParent(options)) : undefined,
        level === 2 && !options.publicMode ? loadAnomalies(period, withParent(options)) : undefined,
      ]);
      dbQueryDuration.observe({ query_type: 'select', table: 'regions+mv_payments' }, (Date.now() - queryStart) / 1000);

      const amounts = rows.map((row) => toAmount(row.gross));
      const bins = buildQuantileBins(amounts.filter((amount): amount is number => amount !== null && amount > 0).sort((a, b) => a - b));

      const features = rows.map((row, index): ChoroplethFeature => {
        const amount = amounts[index];
        // Zero is a figure too, so visitors see it as the lowest group.
        const classIndex = options.publicMode && amount === 0 ? 0 : mapClass(amount, bins);
        return {
          type: 'Feature',
          id: row.id,
          geometry: row.geometry,
          properties: {
            regionId: row.id,
            code: row.code,
            name: row.name,
            centroid: row.centroid.coordinates,
            reported: amount !== null,
            ...(level === 1 ? { reportedRegencies: row.reported, expectedRegencies: row.expected } : {}),
            classIndex,
            classLabel: classIndex === null ? NOT_REPORTED_LABEL : classIndex === ZERO_CLASS ? 'Rp 0' : bins[classIndex]?.label ?? 'Kelas 1',
            ...(options.publicMode
              ? {}
              : {
                  isPublished: row.is_published,
                  value: amount,
                  shareAmount: toAmount(row.share),
                  netAmount: toAmount(row.net),
                  ...(comparison ? { comparison: comparison.byRegion.get(row.id) } : {}),
                  ...(anomalies?.has(row.id) ? { anomaly: anomalies.get(row.id) } : {}),
                }),
          },
        };
      });

      // Public mode must not expose rupiah class boundaries: keep labels only.
      const legend: LegendDefinition = {
        method: 'quantile',
        bins: options.publicMode ? [] : bins.map((bin) => bin.max),
        labels: bins.map((bin) => bin.label),
        ranges: bins.map((bin): LegendRange => (options.publicMode ? { label: bin.label } : { min: bin.min, max: bin.max, label: bin.label })),
      };

      return {
        type: 'FeatureCollection',
        features,
        metadata: {
          period,
          level,
          ...(parent ? { parent } : {}),
          ...(comparison ? { comparison: comparison.summary } : {}),
          legend,
          public: Boolean(options.publicMode),
          totals: {
            reportedRegencies: rows.reduce((total, row) => total + row.reported, 0),
            expectedRegencies: rows.reduce((total, row) => total + row.expected, 0),
            ...(options.publicMode
              ? {}
              : {
                  unpublishedRegions: rows.filter((row) => row.is_published === false).length,
                  gross: sumAmounts(rows.map((row) => row.gross)),
                  share: sumAmounts(rows.map((row) => row.share)),
                  net: sumAmounts(rows.map((row) => row.net)),
                }),
          },
        },
      };
    },
    { ttl: loadEnv().choroplethCacheTtl },
  );
}

/** In degrees, about one kilometre: less than a pixel while the whole country is in view. */
const OVERVIEW_TOLERANCE = 0.01;
const BOUNDARIES_CACHE_SECONDS = 24 * 60 * 60;

/**
 * Boundaries by region id. They are twenty times the size of the figures and
 * never depend on month or reader, so they travel apart and stay in the browser.
 * Coarse for the whole country unless `detail` is asked for; exact within one province.
 */
export async function getBoundaries({ level, parent, detail = false }: { level: 1 | 2; parent?: string; detail?: boolean }): Promise<Record<string, Geometry>> {
  const exact = detail || Boolean(parent);
  return getCached(`geo:boundaries:${level}:${parent ?? 'all'}:${exact ? 'exact' : 'coarse'}`, async () => {
    if (parent) await findParent(parent);
    const { rows } = await getPgPool().query<{ id: string; geometry: Geometry }>(
      `SELECT id::text, ST_AsGeoJSON(${exact ? 'geom, 4' : `ST_SimplifyPreserveTopology(geom, ${OVERVIEW_TOLERANCE}), 3`})::json AS geometry
         FROM regions WHERE level = $1 AND ($2::uuid IS NULL OR parent_id = $2)`,
      [level, parent ?? null],
    );
    return Object.fromEntries(rows.map((row) => [row.id, row.geometry]));
  }, { ttl: BOUNDARIES_CACHE_SECONDS });
}

/**
 * Distinct months (YYYY-MM) present in mv_payments_with_cut, newest first.
 */
export async function listPeriods(filter: RevenueFilter = {}): Promise<string[]> {
  return getCached<string[]>(
    `geo:periods:${filterKey(filter)}`,
    async () => {
      const pool = getPgPool();
      const queryStart = Date.now();
      const { rows } = await pool.query<{ period: string }>(
        `SELECT DISTINCT to_char(period, 'YYYY-MM') AS period
         FROM mv_payments_with_cut
         WHERE ${filter.publishedOnly ? 'public_gross_amount IS NOT NULL' : 'TRUE'} AND ($1::uuid[] IS NULL OR region_id = ANY($1))
         ORDER BY period DESC`,
        [filter.scope ?? null]
      );
      dbQueryDuration.observe({ query_type: 'select', table: 'mv_payments' }, (Date.now() - queryStart) / 1000);
      return rows.map((row) => row.period);
    },
    { ttl: loadEnv().choroplethCacheTtl }
  );
}

export const geoService = { buildChoropleth, getBoundaries, listPeriods };
