import { loadEnv } from '../config/env';
import { getPgPool } from '../db/postgres';
import { getCached, invalidateCacheByPrefix } from '../db/redis';
import { AppError } from '../utils/app-error';
import { logger } from '../utils/logger';
import { dbQueryDuration } from '../utils/metrics';
import { sumAmounts, toAmount } from '../utils/money';
import { addMonths, currentPeriod } from '../utils/period';

import { SqlParams, filterKey, monthlyRevenueSql, regionConditionSql, type RevenueFilter } from './revenue-read-model';

import type { Region, RegionListParams, RegionSummary, TrendPoint } from '../types/region';

// Level integer mapping (matches DB schema)
const LEVEL_MAP: Record<string, number> = {
  province: 1,
  regency: 2,
  district: 3,
  village: 4,
};

const LEVEL_REVERSE: Record<number, string> = {
  1: 'province',
  2: 'regency',
  3: 'district',
  4: 'village',
};

function buildRegionListCacheKey(params: RegionListParams): string {
  const parts = ['regions', 'list'];
  if (params.level) parts.push(`level:${params.level}`);
  if (params.parent) parts.push(`parent:${params.parent}`);
  return parts.join(':');
}

export async function listRegions(params: RegionListParams): Promise<Region[]> {
  const cacheKey = buildRegionListCacheKey(params);

  return getCached<Region[]>(
    cacheKey,
    async () => {
      const pool = getPgPool();
      const queryStart = Date.now();

      // Provinces and kabupaten/kota are 552 rows; lower levels are only listed per parent.
      const conditions: string[] = params.parent ? [] : ['level <= 2'];
      const values: (string | number)[] = [];
      let idx = 1;

      if (params.level) {
        const levelNum = LEVEL_MAP[params.level];
        if (levelNum) {
          conditions.push(`level = $${idx++}`);
          values.push(levelNum);
        }
      }

      if (params.parent) {
        conditions.push(`parent_id = $${idx++}`);
        values.push(params.parent);
      }

      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const sql = `
        SELECT id::text, code_bps AS code, name, level, parent_id::text AS "parentId"
        FROM regions
        ${where}
        ORDER BY name
      `;

      const { rows } = await pool.query(sql, values);
      dbQueryDuration.observe({ query_type: 'select', table: 'regions' }, (Date.now() - queryStart) / 1000);

      const result = rows.map((row: Record<string, unknown>) => ({
        id: row.id as string,
        code: row.code as string,
        name: row.name as string,
        level: LEVEL_REVERSE[row.level as number] ?? 'province',
        parentId: (row.parentId as string) ?? undefined,
      })) as Region[];

      logger.debug({ cacheKey, count: result.length }, 'Region list built from database');
      return result;
    },
    { ttl: 600, keyPrefix: 'regions' } // 10 minute TTL for region list (rarely changes)
  );
}

export async function getRegionSummary(
  regionId: string,
  range: { from?: string; to?: string } = {},
  filter: RevenueFilter = {}
): Promise<RegionSummary> {
  const to = range.to ?? currentPeriod();
  const from = range.from ?? addMonths(to, -5);
  if (from > to) throw new AppError('Periode awal harus sebelum atau sama dengan periode akhir', 400);
  const cacheKey = `summary:${regionId}:${from}:${to}:${filterKey(filter)}`;

  return getCached<RegionSummary>(
    cacheKey,
    async () => {
      const pool = getPgPool();
      const queryStart = Date.now();

      // Get region metadata
      const regionRes = await pool.query(
        'SELECT id::text, code_bps AS code, name, level, parent_id::text AS "parentId" FROM regions WHERE id = $1',
        [regionId]
      );
      if (regionRes.rows.length === 0) {
        throw new AppError('Wilayah tidak ditemukan', 404);
      }
      const regionRow = regionRes.rows[0];
      const region: Region = {
        id: regionRow.id,
        code: regionRow.code,
        name: regionRow.name,
        level: (LEVEL_REVERSE[regionRow.level] ?? 'province') as import('../types/region').RegionLevel,
        parentId: regionRow.parentId ?? undefined,
      };

      const params = new SqlParams();
      const { rows } = await pool.query<{ period: string; gross: string; share: string; net: string }>(
        `SELECT to_char(m.period, 'YYYY-MM') AS period,
                SUM(m.gross_amount) AS gross, SUM(m.share_amount) AS share, SUM(m.net_amount) AS net
           FROM ${monthlyRevenueSql(params, filter, [{ from, to }])} m
           JOIN regions r ON r.id = m.region_id
          WHERE ${regionConditionSql(params, { ...filter, regionIds: [regionId] })}
          GROUP BY m.period ORDER BY m.period`,
        params.values,
      );
      dbQueryDuration.observe({ query_type: 'select', table: 'mv_payments_with_cut' }, (Date.now() - queryStart) / 1000);

      const monthlyBreakdown = rows.map((row) => ({
        period: row.period,
        amount: toAmount(row.gross) ?? 0,
        shareAmount: toAmount(row.share) ?? 0,
        netAmount: toAmount(row.net) ?? 0,
      }));
      const trend: TrendPoint[] = monthlyBreakdown.map(({ period, amount }) => ({ period, amount }));
      const result: RegionSummary = {
        region,
        from,
        to,
        totalAmount: sumAmounts(rows.map((row) => row.gross)),
        shareAmount: sumAmounts(rows.map((row) => row.share)),
        netAmount: sumAmounts(rows.map((row) => row.net)),
        trend,
        monthlyBreakdown,
        lastUpdated: new Date().toISOString(),
      };

      logger.debug({ cacheKey, regionId, trendPoints: trend.length }, 'Region summary built from database');
      return result;
    },
    { ttl: loadEnv().regionSummaryCacheTtl, keyPrefix: 'petakeu:regions' }
  );
}

export async function invalidateRegionCache(): Promise<void> {
  await invalidateCacheByPrefix('regions');
  logger.info('Region cache invalidated');
}

export const regionService = {
  listRegions,
  getRegionSummary,
  invalidateRegionCache,
};