import { loadEnv } from '../config/env';
import { getPgPool } from '../db/postgres';
import { getCached, invalidateCacheByPrefix } from '../db/redis';
import { logger } from '../utils/logger';
import { dbQueryDuration } from '../utils/metrics';
import { sumAmounts, toAmount } from '../utils/money';

import { SqlParams, filterKey, monthlyRevenueSql, regionConditionSql, type RevenueFilter } from './revenue-read-model';

import type { Geometry } from 'geojson';
import type {
  ChoroplethFeature,
  ChoroplethResponse,
  LegendDefinition,
  LegendRange,
  QuantileBin,
} from '../types/geo';

function buildQuantileBins(sortedTotals: number[]): QuantileBin[] {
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

function resolveQuantileIndex(value: number, bins: QuantileBin[]): number {
  if (!bins.length) return 0;
  for (let i = 0; i < bins.length; i++) {
    if (value <= bins[i].max) return bins[i].index;
  }
  return bins[bins.length - 1]?.index ?? 0;
}

export interface ChoroplethOptions {
  /** Leave out every rupiah figure. */
  publicMode?: boolean;
  /** 2 (kabupaten/kota, default) or 1 (provinces, each the sum of its kabupaten/kota). */
  level?: 1 | 2;
  parent?: string;
  filter?: RevenueFilter;
}

interface ChoroplethRow {
  id: string;
  code: string;
  name: string;
  geometry: Geometry;
  centroid: { coordinates: [number, number] };
  gross: string | null;
  share: string | null;
  net: string | null;
  is_published: boolean | null;
  reported: number;
  expected: number;
}

export const NOT_REPORTED_LABEL = 'Belum lapor';

async function queryChoropleth(period: string, level: 1 | 2, options: ChoroplethOptions): Promise<ChoroplethRow[]> {
  const params = new SqlParams();
  const filter: RevenueFilter = { ...options.filter, ...(options.parent && level === 2 ? { provinceIds: [options.parent] } : {}) };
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
            ST_AsGeoJSON(region.geom, 4)::json AS geometry,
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
    'choropleth', period, level, options.parent ?? 'all', filterKey(options.filter ?? {}), options.publicMode ? 'public' : 'full',
  ].join(':');

  return getCached<ChoroplethResponse>(
    cacheKey,
    async () => {
      const queryStart = Date.now();
      const rows = await queryChoropleth(period, level, options);
      dbQueryDuration.observe({ query_type: 'select', table: 'regions+mv_payments' }, (Date.now() - queryStart) / 1000);

      const amounts = rows.map((row) => toAmount(row.gross));
      const bins = buildQuantileBins(amounts.filter((amount): amount is number => amount !== null && amount > 0).sort((a, b) => a - b));

      const features = rows.map((row, index): ChoroplethFeature => {
        const amount = amounts[index];
        const classIndex = amount === null ? null : resolveQuantileIndex(amount, bins);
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
            classLabel: classIndex === null ? NOT_REPORTED_LABEL : bins[classIndex]?.label ?? 'Kelas 1',
            ...(options.publicMode
              ? {}
              : {
                  isPublished: row.is_published,
                  value: amount,
                  shareAmount: toAmount(row.share),
                  netAmount: toAmount(row.net),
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
    { ttl: loadEnv().choroplethCacheTtl, keyPrefix: 'petakeu:geo' },
  );
}

/**
 * Distinct months (YYYY-MM) present in mv_payments_with_cut, newest first.
 * Cached under `petakeu:geo:choropleth:periods` so invalidateChoroplethCache()
 * (called by the upload worker after the MV refresh) clears it too.
 */
export async function listPeriods(filter: RevenueFilter = {}): Promise<string[]> {
  return getCached<string[]>(
    `choropleth:periods:${filter.publishedOnly ? 'published' : 'confirmed'}`,
    async () => {
      const pool = getPgPool();
      const queryStart = Date.now();
      const { rows } = await pool.query<{ period: string }>(
        `SELECT DISTINCT to_char(period, 'YYYY-MM') AS period
         FROM mv_payments_with_cut
         ${filter.publishedOnly ? 'WHERE is_published' : ''}
         ORDER BY period DESC`
      );
      dbQueryDuration.observe({ query_type: 'select', table: 'mv_payments' }, (Date.now() - queryStart) / 1000);
      return rows.map((row) => row.period);
    },
    { ttl: loadEnv().choroplethCacheTtl, keyPrefix: 'petakeu:geo' }
  );
}

export async function invalidateChoroplethCache(): Promise<void> {
  await invalidateCacheByPrefix('geo:choropleth');
  logger.info('Choropleth cache invalidated');
}

export const geoService = { buildChoropleth, listPeriods, invalidateChoroplethCache };