import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { auditRetentionDays } from '../config/audit-retention';
import { getPgPool } from '../db/postgres';
import { createApp } from '../server';
import { purgeAuditLogs } from '../services/audit-retention-service';
import { logAudit } from '../services/audit-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, testAccount, withoutAuditGuard } from '../test-utils/integration';
import { regionId } from '../test-utils/revenue-fixtures';

import type { IntegrationGate } from '../test-utils/integration';

const EVENT = `it.audit-integrity.${process.pid}`;

describe('audit trail in the database', () => {
  let gate: IntegrationGate = { available: false };
  const run = (sql: string, values: unknown[] = []) => getPgPool().query(sql, values);
  const ages = async () =>
    (await run("SELECT EXTRACT(DAY FROM NOW() - timestamp)::int AS age FROM audit_logs WHERE event = $1 ORDER BY 1", [EVENT])).rows.map((row) => row.age as number);

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    for (const age of [1, 380, 450, 800]) {
      await run("INSERT INTO audit_logs(timestamp, event, action, endpoint, method) VALUES (NOW() - make_interval(days => $1), $2, 'x', 'x', 'x')", [age, EVENT]);
    }
  });
  beforeEach(({ skip }) => {
    if (!gate.available) skip(gate.reason);
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (gate.available) await withoutAuditGuard("DELETE FROM audit_logs WHERE event = $1 OR event = 'audit_logs.retention'", [EVENT]);
    await closeIntegrationClients();
  });

  it('takes new entries, and lets nobody change or remove one', async () => {
    await logAudit({ event: EVENT, action: 'x', endpoint: 'x', method: 'x' });
    const refused = { code: '42501' };
    await expect(run("UPDATE audit_logs SET user_id = 'orang lain' WHERE event = $1", [EVENT])).rejects.toMatchObject(refused);
    await expect(run('DELETE FROM audit_logs WHERE event = $1', [EVENT])).rejects.toMatchObject(refused);
    for (const table of ['audit_logs', 'approval_workflow_events', 'fiscal_period_lock_events']) {
      await expect(run(`TRUNCATE ${table}`), table).rejects.toMatchObject(refused);
    }
    await run("INSERT INTO fiscal_period_lock_events(period, event_type, actor_id) VALUES ('2031-01-01', 'locked', $1)", [EVENT]);
    await expect(run("UPDATE fiscal_period_lock_events SET actor_id = 'x' WHERE actor_id = $1", [EVENT])).rejects.toMatchObject(refused);
    await expect(run('DELETE FROM fiscal_period_lock_events WHERE actor_id = $1', [EVENT])).rejects.toMatchObject(refused);
    await withoutAuditGuard('DELETE FROM fiscal_period_lock_events WHERE actor_id = $1', [EVENT]);
    expect(await ages()).toEqual([0, 1, 380, 450, 800]);
  });

  it('takes whatever somebody sends to leave no trace, and cuts what would fill it', async () => {
    const marked = `${EVENT}.odd`;
    await logAudit({ event: marked, action: 'x', endpoint: `/x?${'a'.repeat(20_000)}`, method: 'x', user_agent: 'b'.repeat(9_000), details: { ['\0key']: 'nul \0', half: '\ud800', deep: [{ a: '\udc00' }], when: new Date(0) } });
    await logAudit({ event: marked, action: 'x', endpoint: '/x', method: 'x', details: { query: 'c'.repeat(100_000) } });
    const { rows } = await run('SELECT endpoint, user_agent, details, length(details::text) AS size FROM audit_logs WHERE event = $1 ORDER BY timestamp, id', [marked]);
    expect(rows).toHaveLength(2);
    expect([rows[0].endpoint.length, rows[0].user_agent.length]).toEqual([500, 500]);
    expect(rows[0].details).toEqual({ '\ufffdkey': 'nul \ufffd', half: '\ufffd', deep: [{ a: '\ufffd' }], when: '1970-01-01T00:00:00.000Z' });
    expect(rows[1].size).toBeLessThan(17_000);
    await withoutAuditGuard('DELETE FROM audit_logs WHERE event = $1', [marked]);
  });

  it('says which target a typed one replaces', async () => {
    const [admin, region] = [await testAccount('admin'), await regionId('3319')];
    const app = await listenApp(await createApp());
    const set = async (target: number) => {
      const answer = await fetch(`${app.baseUrl}/api/analytics/targets`, { method: 'POST', headers: { authorization: admin.header, 'content-type': 'application/json' }, body: JSON.stringify({ regionId: region, period: '2031-02', revenueType: 'pkb', target }) });
      expect(answer.status).toBe(201);
    };
    try {
      await run("DELETE FROM revenue_targets WHERE region_id = $1 AND period = '2031-02-01'", [region]);
      await set(100);
      await set(250);
      const { rows } = await run("SELECT details->'before' AS before, details->'after' AS after FROM audit_logs WHERE event = 'target.set' AND user_id = $1 ORDER BY timestamp, id", [admin.id]);
      expect(rows).toEqual([{ before: null, after: 100 }, { before: 100, after: 250 }]);
    } finally {
      await closeServer(app.server);
      await run("DELETE FROM revenue_targets WHERE region_id = $1 AND period = '2031-02-01'", [region]);
      await removeTestAccounts();
    }
  });

  it('keeps entries of the last year even from the retention job', async () => {
    const client = await getPgPool().connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL petakeu.audit_retention = 'on'");
      await expect(client.query("DELETE FROM audit_logs WHERE event = $1 AND timestamp > NOW() - INTERVAL '10 days'", [EVENT])).rejects.toMatchObject({ code: '42501' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('loses only what is past its retention, and says so', async () => {
    expect(await purgeAuditLogs()).toBe(0);
    vi.stubEnv('AUDIT_RETENTION_DAYS', '400');
    expect(await purgeAuditLogs()).toBeGreaterThanOrEqual(2);
    expect(await ages()).toEqual([0, 1, 380]);
    const { rows } = await run("SELECT user_id, details FROM audit_logs WHERE event = 'audit_logs.retention' ORDER BY timestamp DESC LIMIT 1");
    expect(rows[0]).toMatchObject({ user_id: 'system:maintenance', details: { retentionDays: 400 } });
    expect(await purgeAuditLogs()).toBe(0);
  });

  it.each(['30', '364', '1.5', 'selamanya'])('refuses a retention of %s days', (value) => {
    expect(() => auditRetentionDays({ AUDIT_RETENTION_DAYS: value })).toThrow(/at least 365/);
  });
});
