import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runMigrations } from "../db/migrate";
import { getPgPool, shutdownPg } from "../db/postgres";
import { loadRegionReference } from "../services/region-reference-service";
import { closeIntegrationClients, probeIntegrationInfrastructure, type IntegrationGate } from "../test-utils/integration";
import legacyRegions from "../test-utils/legacy-regions.json";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");
const mainUrl = process.env.DATABASE_URL ?? "";

/** Landmarks whose kabupaten/kota is beyond doubt: [place, lon, lat, BPS code]. */
const LANDMARKS: Array<[string, number, number, string]> = [
  ["Banda Aceh", 95.3217, 5.5535, "1171"],
  ["Monas", 106.8272, -6.1754, "3173"],
  ["Gedung Sate, Bandung", 107.6186, -6.9025, "3273"],
  ["Tugu Pahlawan, Surabaya", 112.7378, -7.2458, "3578"],
  ["Lapangan Puputan, Denpasar", 115.2167, -8.6573, "5171"],
  ["Kudus", 110.8405, -6.8048, "3319"],
  ["Sorong", 131.2822, -0.8772, "9271"],
  ["Merauke", 140.4035, -8.4957, "9501"],
  ["Wamena", 138.9425, -4.0957, "9702"],
  ["Nabire", 135.5005, -3.3745, "9604"]
];

async function checkReferenceData() {
  const pool = getPgPool();
  const { rows: levels } = await pool.query(
    `SELECT level, count(*)::int AS total, count(*) FILTER (WHERE NOT ST_IsValid(geom) OR ST_IsEmpty(geom))::int AS broken
       FROM regions WHERE code_kemendagri IS NOT NULL GROUP BY level ORDER BY level`
  );
  expect(levels).toEqual([
    { level: 1, total: 38, broken: 0 },
    { level: 2, total: 514, broken: 0 }
  ]);

  const { rows: orphans } = await pool.query(
    `SELECT r.name FROM regions r LEFT JOIN regions p ON p.id = r.parent_id
      WHERE r.level = 2 AND (p.level IS DISTINCT FROM 1 OR p.code_bps <> left(r.code_bps, 2))`
  );
  expect(orphans).toEqual([]);

  const { rows: overlaps } = await pool.query(
    `SELECT a.name, b.name AS other FROM regions a JOIN regions b ON a.level = 2 AND b.level = 2 AND a.id < b.id AND a.geom && b.geom
      WHERE ST_Area(ST_Intersection(a.geom, b.geom)) > 0.01 * LEAST(ST_Area(a.geom), ST_Area(b.geom))`
  );
  expect(overlaps).toEqual([]);

  for (const [place, lon, lat, code] of LANDMARKS) {
    const { rows } = await pool.query(
      `SELECT code_bps FROM regions WHERE ST_Covers(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)) ORDER BY level`,
      [lon, lat]
    );
    expect(rows.map((row) => row.code_bps), place).toEqual([code.slice(0, 2), code]);
  }
}

describe("region reference data", () => {
  let gate: IntegrationGate = { available: false };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
  });
  afterAll(() => closeIntegrationClients());

  it("is complete, valid and correctly placed", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await loadRegionReference();
    await checkReferenceData();
  });

  it("does nothing on the second load", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await expect(loadRegionReference()).resolves.toMatchObject({ applied: false });
  });
});

describe("upgrading a database seeded with the demo rectangles", () => {
  const database = `upgrade_${randomUUID().slice(0, 8)}`;
  let gate: IntegrationGate = { available: false };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    await getPgPool().query(`CREATE DATABASE ${database}`);
    await shutdownPg();
    process.env.DATABASE_URL = mainUrl.replace(/\/[^/?]+(\?|$)/, `/${database}$1`);
  });

  afterAll(async () => {
    await shutdownPg();
    process.env.DATABASE_URL = mainUrl;
    if (gate.available) await getPgPool().query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await closeIntegrationClients();
  });

  it("keeps every payment on the region users saw, under its official code", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);

    // Exactly what a database at migration 019 looks like.
    const legacy = new Client({ connectionString: process.env.DATABASE_URL });
    await legacy.connect();
    try {
      await legacy.query("CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
      const files = (await readdir(MIGRATIONS_DIR)).filter((file) => /^\d+_.+\.sql$/.test(file) && Number.parseInt(file, 10) <= 19).sort();
      for (const file of files) {
        await legacy.query(await readFile(path.join(MIGRATIONS_DIR, file), "utf8"));
        await legacy.query("INSERT INTO _migrations(name) VALUES ($1)", [file]);
      }
      await legacy.query(
        `WITH seed AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(code text, name text, "parentCode" text)),
              provinces AS (
                INSERT INTO regions(id, code_bps, name, level, geom)
                SELECT gen_random_uuid(), code, name, 1, ST_Multi(ST_MakeEnvelope(100, -1, 101, 0, 4326)) FROM seed WHERE "parentCode" IS NULL
                RETURNING id, code_bps)
         INSERT INTO regions(id, code_bps, name, level, parent_id, geom)
         SELECT gen_random_uuid(), seed.code, seed.name, 2, provinces.id, ST_Multi(ST_MakeEnvelope(100, -1, 101, 0, 4326))
           FROM seed JOIN provinces ON provinces.code_bps = seed."parentCode"`,
        [JSON.stringify(legacyRegions)]
      );
      // One distinct payment per kabupaten/kota, so any mix-up shows.
      await legacy.query(
        `INSERT INTO payments(id, region_id, period, amount, source, gross_amount, share_amount, net_amount)
         SELECT gen_random_uuid(), id, '2026-01-01', n * 1000, 'legacy', n * 1000, n * 150, n * 850
           FROM (SELECT id, row_number() OVER (ORDER BY code_bps) AS n FROM regions WHERE level = 2) numbered`
      );
      // What the new version cannot carry over silently.
      await legacy.query(
        `INSERT INTO payments(id, region_id, period, amount, gross_amount, share_amount, net_amount, source) SELECT gen_random_uuid(), id, '2025-01-01', 9999, 9999, 1500, 8499, 'provinsi' FROM regions WHERE level = 1 LIMIT 1`
      );
      const waiting = await legacy.query(
        `INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status) VALUES (gen_random_uuid(), 'lama.xlsx', 'x', 1, 'lama', 'awaiting_confirmation') RETURNING id`
      );
      await legacy.query("INSERT INTO staged_upload_rows(upload_id, row_number, raw_values, status) VALUES ($1, 2, '{}', 'invalid')", [waiting.rows[0].id]);
    } finally {
      await legacy.end();
    }
    const paymentsByRegion = async () =>
      (await getPgPool().query("SELECT p.region_id, p.amount::text, r.name, r.code_bps FROM payments p JOIN regions r ON r.id = p.region_id ORDER BY p.amount")).rows;
    const before = await paymentsByRegion();

    const warnings = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await runMigrations();
    expect(warnings.mock.calls.flat().join()).toContain("1 payments (total 9999.00) are recorded for a province");
    warnings.mockRestore();
    const { rows: uploads } = await getPgPool().query("SELECT status, errors->0->>'message' AS message FROM uploads");
    expect(uploads).toEqual([{ status: "failed", message: expect.stringContaining("Unggah ulang berkas yang sama") }]);
    const result = await loadRegionReference();
    expect(result).toMatchObject({ applied: true, matched: legacyRegions.length, inserted: 552 - legacyRegions.length, unknown: [] });
    await checkReferenceData();

    const after = await paymentsByRegion();
    expect(after.map((row) => [row.region_id, row.amount])).toEqual(before.map((row) => [row.region_id, row.amount]));
    const codeOf = (legacyName: string) => after[before.findIndex((row) => row.name === legacyName)].code_bps;
    expect(codeOf("Kota Bandung")).toBe("3273");
    expect(codeOf("Kota Serang")).toBe("3673");
    expect(codeOf("Kota Jakarta Pusat")).toBe("3173");
    expect(codeOf("Kota Sorong")).toBe("9271");

    // Running the whole upgrade again changes nothing.
    await runMigrations();
    await expect(loadRegionReference()).resolves.toMatchObject({ applied: false });
    expect(await paymentsByRegion()).toEqual(after);
  }, 60_000);
});
