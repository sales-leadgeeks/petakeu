import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { APPLICATION_ROLE, ensureApplicationRole } from '../db/application-role';
import { getPgPool } from '../db/postgres';
import { closeIntegrationClients, probeIntegrationInfrastructure } from '../test-utils/integration';

import type { IntegrationGate } from '../test-utils/integration';

const PASSWORD = "uji 'kutip' \\ dan \"lainnya\"";

describe('the role of the application', () => {
  let gate: IntegrationGate = { available: false };
  let app: Client;
  const connect = async (password: string) => {
    const url = new URL(process.env.DATABASE_URL!);
    url.username = APPLICATION_ROLE;
    url.password = encodeURIComponent(password);
    const client = new Client({ connectionString: url.href });
    await client.connect();
    return client;
  };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    await ensureApplicationRole('yang lama');
    await Promise.all([ensureApplicationRole(PASSWORD), ensureApplicationRole(PASSWORD)]);
    app = await connect(PASSWORD);
  });
  beforeEach(({ skip }) => {
    if (!gate.available) skip(gate.reason);
  });
  afterAll(async () => {
    if (app) await app.end();
    if (gate.available) await getPgPool().query(`DROP OWNED BY ${APPLICATION_ROLE}; DROP ROLE ${APPLICATION_ROLE}`);
    await closeIntegrationClients();
  });

  it('works with the rows of every table, and refreshes the figures', async () => {
    const { rows } = await app.query<{ name: string; ok: boolean }>(
      `SELECT c.relname AS name, has_table_privilege(c.oid, 'SELECT') AND (c.relkind = 'm' OR has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE')) AS ok
         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'm') AND c.relname NOT IN ('_migrations', 'spatial_ref_sys')`);
    expect(rows.length).toBeGreaterThan(25);
    expect(rows.filter(({ ok }) => !ok)).toEqual([]);
    await app.query('SELECT refresh_mv_payments_with_cut()');
    await app.query('BEGIN; LOCK TABLE fiscal_rules IN SHARE ROW EXCLUSIVE MODE; ROLLBACK');
  });

  it.each([
    'ALTER TABLE audit_logs DISABLE TRIGGER ALL',
    'TRUNCATE audit_logs',
    'DROP TABLE payments',
    'CREATE TABLE lain (id INT)',
    "DELETE FROM _migrations",
    "COPY (SELECT 1) TO PROGRAM 'true'",
    'CREATE ROLE lain SUPERUSER',
    'SET ROLE petakeu',
    'SET session_replication_role = replica',
  ])('may not: %s', async (statement) => {
    await expect(app.query(statement)).rejects.toMatchObject({ code: '42501' });
  });

  it('has one password at a time', async () => {
    await expect(connect('yang lama')).rejects.toMatchObject({ code: '28P01' });
  });
});
