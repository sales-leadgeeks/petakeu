import { getPgPool } from '../db/postgres';
import { buildQuantileBins, resolveQuantileIndex } from '../services/geo-service';

import type { ReportData } from './report-data';
import type { ReportMap } from '../types/printable-report';

/** Details smaller than this part of the map's width disappear in print anyway. */
const DETAIL = 1 / 1_500;

/** The regions of the report with their class, five groups of equal size by the amount the report is about. */
export async function loadReportMap({ regions }: Pick<ReportData, 'regions'>): Promise<ReportMap | null> {
  const ids = regions.map((region) => region.regionId);
  const box = await getPgPool().query<{ x: number | null; y: number; width: number; height: number }>(
    `SELECT ST_XMin(e)::float8 AS x, -ST_YMax(e)::float8 AS y, (ST_XMax(e) - ST_XMin(e))::float8 AS width, (ST_YMax(e) - ST_YMin(e))::float8 AS height
       FROM (SELECT ST_Extent(geom) AS e FROM regions WHERE id = ANY($1::uuid[])) extent`,
    [ids],
  );
  const { x, y, width, height } = box.rows[0];
  if (x === null || !(width > 0) || !(height > 0)) return null;
  const tolerance = Math.max(width, height) * DETAIL;
  const digits = Math.max(2, Math.ceil(-Math.log10(tolerance)) + 1);
  const shapes = await getPgPool().query<{ id: string; level: number; path: string }>(
    `SELECT id::text, level, ST_AsSVG(ST_SimplifyPreserveTopology(geom, $2), 0, $3::int) AS path
       FROM regions
      WHERE geom IS NOT NULL AND (id = ANY($1::uuid[]) OR id IN (SELECT parent_id FROM regions WHERE id = ANY($1::uuid[])))`,
    [ids, tolerance, digits],
  );
  const paths = new Map(shapes.rows.map((shape) => [shape.id, shape.path]));
  const amounts = regions.flatMap((region) => (region.actual !== null && region.actual > 0 ? [region.actual] : [])).sort((a, b) => a - b);
  const bins = buildQuantileBins(amounts);
  const provinces = shapes.rows.filter((shape) => shape.level === 1);
  const margin = Math.max(width, height) * 0.01;
  return {
    viewBox: [x - margin, y - margin, width + 2 * margin, height + 2 * margin],
    regions: regions.flatMap(({ regionId, regionName, actual }) => {
      const path = paths.get(regionId);
      return path ? [{ id: regionId, name: regionName, path, classIndex: actual === null ? null : resolveQuantileIndex(actual, bins) }] : [];
    }),
    provinces: provinces.length > 1 ? provinces.map((shape) => shape.path) : [],
    classes: bins.map(({ min, max }) => ({ min, max })),
  };
}
