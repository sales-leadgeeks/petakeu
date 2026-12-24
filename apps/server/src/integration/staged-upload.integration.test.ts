import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getPgPool } from "../db/postgres";
import { processUpload } from "../jobs/upload-worker";
import {
  closeIntegrationClients,
  createExcelBuffer,
  probeIntegrationInfrastructure,
  type IntegrationGate
} from "../test-utils/integration";

import type { Job } from "bullmq";

const previousSetting = process.env.UPLOAD_REQUIRE_CONFIRMATION;

describe("staging an upload", () => {
  let gate: IntegrationGate = { available: false };
  const uploadId = randomUUID();

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    process.env.UPLOAD_REQUIRE_CONFIRMATION = "true";
  });

  afterAll(async () => {
    process.env.UPLOAD_REQUIRE_CONFIRMATION = previousSetting;
    await closeIntegrationClients();
  });

  it("never exposes a partly staged file to a polling client", async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const pool = getPgPool();
    const { rows: regions } = await pool.query<{ code_bps: string; name: string }>(
      "SELECT code_bps, name FROM regions WHERE level = 2 ORDER BY code_bps LIMIT 40"
    );
    const workbook = await createExcelBuffer(
      regions.map((region) => [region.code_bps, region.name, "2020-01", "1000", "PAD"])
    );
    const buffer = workbook.toString("base64");
    await pool.query(
      `INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status, created_by)
       VALUES ($1, 'atomic.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1, $2, 'queued', 'it')`,
      [uploadId, `it-${uploadId}`]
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
    await processUpload({ id: "atomic", data: { uploadId, buffer } } as unknown as Job);
    staging = false;
    await poller;

    const { rows: final } = await pool.query("SELECT status, row_count, valid_row_count FROM uploads WHERE id = $1", [uploadId]);
    expect(final[0]).toEqual({ status: "awaiting_confirmation", row_count: 40, valid_row_count: 40 });
    observed.delete("awaiting_confirmation:40");
    for (const state of observed) expect(state).toMatch(/:0$/);
    expect(observed).toContain("parsing:0");
  });
});
