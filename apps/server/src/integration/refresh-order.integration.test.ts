import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getPgPool } from '../db/postgres';
import { closeIntegrationClients, probeIntegrationInfrastructure } from '../test-utils/integration';
import { importRows, resetRevenue } from '../test-utils/revenue-fixtures';

import type { IntegrationGate } from '../test-utils/integration';

describe('refreshing figures', () => {
  let gate: IntegrationGate = { available: false };
  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (gate.available) await resetRevenue();
  });
  afterAll(async () => {
    if (gate.available) await resetRevenue();
    await closeIntegrationClients();
  });

  it('never puts former revenue back, although a target is saved in the middle of it', async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await importRows([['Kode BPS', 'Wilayah', 'Periode', 'Nominal'], ['3319', 'Kab. Kudus', '2026-03', 100]]);
    const pool = getPgPool();
    await pool.query('UPDATE payments SET gross_amount = 250, amount = 250');
    const [publication, target] = await Promise.all([pool.connect(), pool.connect()]);
    try {
      await publication.query('BEGIN');
      await publication.query('SELECT refresh_mv_payments_with_cut()');
      const { rows: [{ pid }] } = await target.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const second = target.query('SELECT refresh_monthly_figures()');
      await expect.poll(async () => (await pool.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1', [pid])).rows[0].wait_event_type).toBe('Lock');
      await publication.query('COMMIT');
      await second;
    } finally {
      publication.release();
      target.release();
    }
    const { rows } = await pool.query('SELECT m.gross_amount::float8 AS monthly, t.gross_amount::float8 AS typed FROM mv_monthly_figures m JOIN mv_payments_with_cut t USING (region_id, period)');
    expect(rows).toEqual([{ monthly: 250, typed: 250 }]);
  });
});
