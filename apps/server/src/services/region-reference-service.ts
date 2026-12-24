import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { getPgPool } from '../db/postgres';
import { logger } from '../utils/logger';
import { regionNameKey } from '../utils/region-name';

import type { PoolClient } from 'pg';

const DATA_DIR = path.resolve(__dirname, '../../data/regions');
const REFERENCE_NAME = 'regions';
/** Arbitrary constant: serialises loaders started by several processes at once. */
const LOCK_KEY = 7_024_001;

export interface OfficialRegion {
  code: string;
  /** BPS code used before the 2022 provinces of Papua, when it differs. */
  previousCode: string | null;
  kemendagriCode: string;
  name: string;
  level: 1 | 2;
}

interface ExistingRegion {
  id: string;
  code: string;
  kemendagriCode: string | null;
  name: string;
  level: number;
}

export interface RegionLoadResult {
  applied: boolean;
  matched: number;
  inserted: number;
  /** Rows that exist in the database but in no official list; they are left alone. */
  unknown: string[];
}

function parseCsv(text: string): string[][] {
  // The two reference files are ours and contain neither quotes nor commas in values.
  return text.trim().split('\n').slice(1).map((line) => line.split(','));
}

export async function readOfficialRegions(): Promise<OfficialRegion[]> {
  return parseCsv(await readFile(path.join(DATA_DIR, 'codes.csv'), 'utf8')).map(([code, previousCode, kemendagriCode, name]) => ({
    code,
    previousCode: previousCode || null,
    kemendagriCode,
    name,
    level: code.length === 2 ? 1 : 2,
  }));
}

/**
 * Pairs each official region with the row that already represents it, so its
 * payments keep their region. Databases seeded with the old demo rectangles
 * carry wrong codes for some cities (3271 was "Kota Bandung"; it is Bogor), so
 * the name users saw decides first and the code only breaks the remaining ties.
 */
export function matchExistingRegions(
  official: readonly OfficialRegion[],
  existing: readonly ExistingRegion[],
): { matches: Map<string, string>; unknown: ExistingRegion[] } {
  const matches = new Map<string, string>();
  const free = new Set(existing);
  const claim = (find: (region: OfficialRegion, row: ExistingRegion) => boolean) => {
    for (const region of official) {
      if (matches.has(region.code)) continue;
      const candidates = [...free].filter((row) => row.level === region.level && find(region, row));
      if (candidates.length !== 1) continue;
      matches.set(region.code, candidates[0].id);
      free.delete(candidates[0]);
    }
  };
  const isOfficial = (row: ExistingRegion) => row.kemendagriCode !== null;

  claim((region, row) => isOfficial(row) && (row.code === region.code || row.kemendagriCode === region.kemendagriCode));
  claim((region, row) => {
    const left = regionNameKey(region.name);
    const right = regionNameKey(row.name);
    return left.key === right.key && left.kind === right.kind;
  });
  claim((region, row) => row.code === region.code || row.code === region.previousCode);
  claim((region, row) => regionNameKey(region.name).key === regionNameKey(row.name).key);
  return { matches, unknown: [...free] };
}

async function applyRegions(client: PoolClient, boundaries: string, aliases: string[][]): Promise<Omit<RegionLoadResult, 'applied'>> {
  const official = await readOfficialRegions();
  const { rows: existing } = await client.query<ExistingRegion>(
    `SELECT id::text, code_bps AS code, code_kemendagri AS "kemendagriCode", name, level FROM regions WHERE level IN (1, 2)`,
  );
  const { matches, unknown } = matchExistingRegions(official, existing);

  await client.query('CREATE TEMP TABLE incoming_regions (code TEXT PRIMARY KEY, parent_code TEXT, geom GEOMETRY(MultiPolygon, 4326)) ON COMMIT DROP');
  await client.query(
    `INSERT INTO incoming_regions
     SELECT feature->>'id', left(feature->>'id', 2),
            ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(feature->'geometry'), 4326)), 3))
       FROM jsonb_array_elements($1::jsonb->'features') AS feature`,
    [boundaries],
  );
  await client.query(
    `INSERT INTO incoming_regions
     SELECT parent_code, NULL, ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Union(geom)), 3))
       FROM incoming_regions GROUP BY parent_code`,
  );

  // Codes are unique and may be exchanged between rows, so clear them first.
  const matchedIds = [...matches.values()];
  await client.query(`UPDATE regions SET code_bps = 'pending:' || id, code_kemendagri = NULL WHERE id = ANY($1::uuid[])`, [matchedIds]);
  for (const level of [1, 2]) {
    const batch = official.filter((region) => region.level === level);
    await client.query(
      `INSERT INTO regions (id, code_bps, code_kemendagri, name, level, parent_id, geom)
       SELECT COALESCE(source.id, gen_random_uuid()), source.code, source.kemendagri, source.name, $5, parent.id, incoming.geom
         FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[]) AS source(id, code, kemendagri, name)
         JOIN incoming_regions incoming ON incoming.code = source.code
         LEFT JOIN regions parent ON parent.code_bps = incoming.parent_code AND parent.level = 1
       ON CONFLICT (id) DO UPDATE SET
         code_bps = EXCLUDED.code_bps, code_kemendagri = EXCLUDED.code_kemendagri, name = EXCLUDED.name,
         parent_id = EXCLUDED.parent_id, geom = EXCLUDED.geom, updated_at = NOW()`,
      [
        batch.map((region) => matches.get(region.code) ?? null),
        batch.map((region) => region.code),
        batch.map((region) => region.kemendagriCode),
        batch.map((region) => region.name),
        level,
      ],
    );
  }

  const aliasRows = [
    ...aliases,
    ...official.filter((region) => region.previousCode).map((region) => [region.code, region.previousCode as string]),
  ];
  await client.query(
    `INSERT INTO region_aliases (alias, normalized_alias, region_id, level, parent_id, created_by, updated_by)
     SELECT source.alias, regexp_replace(lower(source.alias), '[^a-z0-9]', '', 'g'), r.id, r.level, NULL, 'system:reference', 'system:reference'
       FROM unnest($1::text[], $2::text[]) AS source(code, alias)
       JOIN regions r ON r.code_bps = source.code
     ON CONFLICT DO NOTHING`,
    [aliasRows.map(([code]) => code), aliasRows.map(([, alias]) => alias)],
  );

  return { matched: matches.size, inserted: official.length - matches.size, unknown: unknown.map((row) => `${row.code} ${row.name}`) };
}

/**
 * Brings the regions table to the official list committed in data/regions. Safe
 * to call on every start: it does nothing when that version is already loaded.
 */
export async function loadRegionReference(): Promise<RegionLoadResult> {
  const [codes, boundaries, aliases] = await Promise.all(
    ['codes.csv', 'boundaries.geojson', 'aliases.csv'].map((file) => readFile(path.join(DATA_DIR, file), 'utf8')),
  );
  const version = createHash('sha256').update(codes).update(boundaries).update(aliases).digest('hex');

  const client = await getPgPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
    const { rows } = await client.query('SELECT 1 FROM reference_data_versions WHERE name = $1 AND version = $2', [REFERENCE_NAME, version]);
    if (rows.length > 0) {
      await client.query('COMMIT');
      return { applied: false, matched: 0, inserted: 0, unknown: [] };
    }
    const result = await applyRegions(client, boundaries, parseCsv(aliases));
    await client.query(
      `INSERT INTO reference_data_versions (name, version) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET version = EXCLUDED.version, applied_at = NOW()`,
      [REFERENCE_NAME, version],
    );
    await client.query('COMMIT');
    if (result.unknown.length > 0) {
      logger.warn({ regions: result.unknown }, '[regions] Rows outside the official list were left unchanged');
    }
    logger.info({ matched: result.matched, inserted: result.inserted }, '[regions] Official region reference loaded');
    return { applied: true, ...result };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
