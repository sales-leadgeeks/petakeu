import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getPgPool } from "../db/postgres";
import { processUpload } from "../jobs/upload-worker";
import { initStorage, readUploadObject, storeUploadObject } from "../services/storage-service";
import { confirmUpload, purgeAbandonedFiles } from "../services/upload-service";
import {
  closeIntegrationClients,
  createExcelBuffer,
  probeIntegrationInfrastructure,
  type IntegrationGate
} from "../test-utils/integration";

import type { Job } from "bullmq";


describe("staging an upload", () => {
  let gate: IntegrationGate = { available: false };
  const uploadId = randomUUID();

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
  });

  afterAll(async () => {
    await closeIntegrationClients();
  });

  it("never exposes a partly staged file to a polling client", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const pool = getPgPool();
    const { rows: regions } = await pool.query<{ code_bps: string; name: string }>(
      "SELECT code_bps, name FROM regions WHERE level = 2 ORDER BY code_bps LIMIT 40"
    );
    const workbook = await createExcelBuffer(
      // More than go to the database at once.
      regions.flatMap((region) =>
        Array.from({ length: 60 }, (_, month) => [region.code_bps, region.name, `${2016 + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`, String(2000 - month), "PAD"])
      )
    );
    await initStorage();
    await storeUploadObject(`${uploadId}.uji`, workbook, "x");
    await pool.query(
      `INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status, created_by, storage_path)
       VALUES ($1, 'atomic.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1, $2, 'queued', 'it', $3)`,
      [uploadId, `it-${uploadId}`, `${uploadId}.uji`]
    );

    const observed = new Set<string>();
    let staging = true;
    const poller = (async () => {
      while (staging) {
        const { rows } = await pool.query<{ status: string; staged: number }>(
          `SELECT status, (SELECT count(*)::int FROM staged_upload_rows WHERE upload_id = $1) AS staged
             FROM uploads WHERE id = $1`,
          [uploadId]
        );
        observed.add(`${rows[0].status}:${rows[0].staged}`);
      }
    })();
    await processUpload({ id: "atomic", data: { uploadId } } as unknown as Job);
    staging = false;
    await poller;

    const { rows: final } = await pool.query("SELECT status, row_count, valid_row_count FROM uploads WHERE id = $1", [uploadId]);
    expect(final[0]).toEqual({ status: "awaiting_confirmation", row_count: 2400, valid_row_count: 2400 });
    observed.delete("awaiting_confirmation:2400");
    for (const state of observed) expect(state).toMatch(/:0$/);
    expect(observed).toContain("parsing:0");
  });

  it("keeps the files of saved uploads, and drops abandoned ones after a month", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await initStorage();
    const ids: string[] = [];
    const file = async (status: string, days: number) => {
      const id = randomUUID();
      ids.push(id);
      await storeUploadObject(`${id}.uji`, Buffer.from("isi"), "x");
      await getPgPool().query(
        `INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status, created_by, storage_path, updated_at)
         VALUES ($1, 'x.xlsx', 'x', 3, $2, $3, 'it', $4, NOW() - make_interval(days => $5))`,
        [id, `it-${id}`, status, `${id}.uji`, days]
      );
    };
    for (const [status, days] of [["cancelled", 31], ["failed", 40], ["cancelled", 29], ["persisted", 400], ["awaiting_confirmation", 90]] as const) await file(status, days);
    try {
      await purgeAbandonedFiles();
      const { rows } = await getPgPool().query<{ id: string; kept: boolean }>("SELECT id::text, storage_path IS NOT NULL AS kept FROM uploads WHERE id = ANY($1::uuid[])", [ids]);
      expect(ids.map((id) => rows.find((row) => row.id === id)?.kept)).toEqual([false, false, true, true, true]);
      expect(await Promise.all(ids.map(async (id) => (await readUploadObject(`${id}.uji`)) !== null))).toEqual([false, false, true, true, true]);
    } finally {
      await getPgPool().query("DELETE FROM uploads WHERE id = ANY($1::uuid[])", [ids]);
    }
  });

  it("changes a large file as a whole, and keeps what the file said", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const pool = getPgPool();
    const state = async () => (await pool.query<{ revisions: string; raw: string; excluded: number }>(
      `SELECT string_agg(DISTINCT revision::text, ',') AS revisions, md5(string_agg(raw_values::text, '' ORDER BY row_number)) AS raw,
              COUNT(*) FILTER (WHERE excluded)::int AS excluded FROM staged_upload_rows WHERE upload_id = $1`, [uploadId])).rows[0];
    const before = await state();
    // From now on every row is unlike what is saved, which nobody has seen yet.
    await pool.query(
      `INSERT INTO payments(id, region_id, period, amount, gross_amount, share_amount, net_amount, source, revenue_type)
       SELECT gen_random_uuid(), region_id, period, 7, 7, 1, 6, source_raw, revenue_type FROM staged_upload_rows WHERE upload_id = $1`, [uploadId]);
    try {
      const actor = { id: "it", role: "admin" as const };
      await expect(confirmUpload(uploadId, actor, { acknowledgedWarningIds: [] })).rejects.toThrow("2400 baris perlu ditinjau lagi");
      expect(await state()).toEqual({ revisions: "2", raw: before.raw, excluded: 0 });
    } finally {
      await pool.query("DELETE FROM payments WHERE gross_amount = 7 AND source = 'PAD' AND period < '2021-01-01'");
    }
  });
});
