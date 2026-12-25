import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { runMigrations } from '../db/migrate';
import { getPgPool } from '../db/postgres';
import { closeIntegrationClients, probeIntegrationInfrastructure } from '../test-utils/integration';

import type { IntegrationGate } from '../test-utils/integration';

describe('preparing the database', () => {
  let gate: IntegrationGate = { available: false };
  const versions = async () => (await getPgPool().query<{ then: string; now: string }>(
    'SELECT datcollversion AS then, pg_database_collation_actual_version(oid) AS now FROM pg_database WHERE datname = current_database()')).rows[0];
  const index = async () => (await getPgPool().query<{ file: string }>("SELECT pg_relation_filenode('_migrations_pkey') AS file")).rows[0].file;

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeIntegrationClients();
  });

  it('makes the indexes anew when the system sorts text in another way, and only then', async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runMigrations();
    const before = await index();
    await runMigrations();
    expect(await index()).toBe(before);
    await getPgPool().query("UPDATE pg_database SET datcollversion = '1.0' WHERE datname = current_database()");
    await runMigrations();
    expect(await index()).not.toBe(before);
    const { then, now } = await versions();
    expect(then).toBe(now);
  });
});
