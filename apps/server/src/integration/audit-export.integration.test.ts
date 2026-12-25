import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getPgPool } from '../db/postgres';
import { iterateAuditLogs, type AuditLogItem } from '../services/audit-service';
import {
  closeIntegrationClients,
  probeIntegrationInfrastructure,
  withoutAuditGuard,
  type IntegrationGate,
} from '../test-utils/integration';

/**
 * Real-PostgreSQL proof for the audit export keyset cursor: rows that share a
 * microsecond-identical timestamp, with ids whose order disagrees with their
 * insertion order, must each be yielded exactly once in
 * `(timestamp DESC, id DESC)` order even with one row per batch.
 */

/** Replace the leading 8 hex digits so id order is adversarial but unique per run. */
function idWithPrefix(prefix: string): string {
  return `${prefix}${randomUUID().slice(8)}`;
}

interface SeedRow {
  id: string;
  timestamp: string; // microsecond precision, UTC
}

describe('audit-log export keyset paging (real PostgreSQL)', () => {
  let gate: IntegrationGate = { available: false };
  const event = `it.audit-export.${randomUUID()}`;

  const sameInstant = '2026-10-25T03:00:00.000123Z';
  const sameMillisecondLater = '2026-10-25T03:00:00.000456Z';
  const earlier = '2026-10-25T02:59:59.999999Z';

  // Insertion order deliberately disagrees with id order.
  const seed: SeedRow[] = [
    { id: idWithPrefix('7fffffff'), timestamp: sameInstant },
    { id: idWithPrefix('00000000'), timestamp: sameInstant },
    { id: idWithPrefix('ffffffff'), timestamp: sameInstant },
    { id: idWithPrefix('80000000'), timestamp: sameInstant },
    { id: idWithPrefix('0fffffff'), timestamp: sameMillisecondLater },
    { id: idWithPrefix('f0000000'), timestamp: sameMillisecondLater },
    { id: idWithPrefix('aaaaaaaa'), timestamp: earlier },
  ];

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) {
      console.info(`[integration] audit export skipped: ${gate.reason}`);
      return;
    }

    const pool = getPgPool();
    for (const row of seed) {
      await pool.query(
        `INSERT INTO audit_logs (id, timestamp, event, action, endpoint, method, details)
         VALUES ($1::uuid, $2::timestamptz, $3, 'post', '/api/v1/integration', 'POST', $4::jsonb)`,
        [row.id, row.timestamp, event, JSON.stringify({ seed: row.id })],
      );
    }
  });

  afterAll(async () => {
    if (gate.available) {
      try {
        await withoutAuditGuard('DELETE FROM audit_logs WHERE event = $1', [event]);
      } catch (error) {
        console.warn(`[integration cleanup] audit_logs delete failed: ${String(error)}`);
      }
    }
    await closeIntegrationClients();
  });

  it('yields every same-microsecond row exactly once in (timestamp DESC, id DESC) order', async () => {
    if (!gate.available) return;

    // Sanity check: the database really stores identical microsecond timestamps.
    const { rows: stored } = await getPgPool().query<{ distinct_ts: string }>(
      'SELECT COUNT(DISTINCT timestamp)::text AS distinct_ts FROM audit_logs WHERE event = $1',
      [event],
    );
    expect(stored[0].distinct_ts).toBe('3');

    const expected = [...seed]
      .sort((a, b) => (a.timestamp === b.timestamp ? b.id.localeCompare(a.id) : b.timestamp.localeCompare(a.timestamp)))
      .map((row) => row.id);

    const yielded: AuditLogItem[] = [];
    for await (const item of iterateAuditLogs({ event }, { batchSize: 1, maxRows: 100 })) {
      yielded.push(item);
    }

    const ids = yielded.map((item) => item.id);
    expect(ids).toEqual(expected);
    expect(new Set(ids).size).toBe(seed.length);

    // timestamp_utc is mapped back to `timestamp`, rendered in UTC at ms precision.
    const byId = new Map(yielded.map((item) => [item.id, item]));
    expect(byId.get(seed[0].id)?.timestamp).toBe('2026-10-25T03:00:00.000Z');
    expect(byId.get(seed[6].id)?.timestamp).toBe('2026-10-25T02:59:59.999Z');
    expect(byId.get(seed[0].id)?.details).toEqual({ seed: seed[0].id });
  });

  it('pages identically with a larger batch and respects maxRows', async () => {
    if (!gate.available) return;

    const all: string[] = [];
    for await (const item of iterateAuditLogs({ event }, { batchSize: 3, maxRows: 100 })) all.push(item.id);
    const capped: string[] = [];
    for await (const item of iterateAuditLogs({ event }, { batchSize: 2, maxRows: 5 })) capped.push(item.id);

    expect(all).toHaveLength(seed.length);
    expect(capped).toEqual(all.slice(0, 5));
  });
});
