import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { warnAboutMissingBackup } from '../services/backup-service';
import { closeIntegrationClients, probeIntegrationInfrastructure, removeTestAccounts, testAccount } from '../test-utils/integration';

import type { IntegrationGate } from '../test-utils/integration';

describe('a missing backup', () => {
  let gate: IntegrationGate = { available: false };
  const told = async () => (await getPgPool().query<{ person: string; body: string }>(
    "SELECT u.name AS person, n.body FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.kind = 'backup' ORDER BY n.created_at")).rows;

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await removeTestAccounts();
    await getPgPool().query('DELETE FROM backup_runs');
    vi.stubEnv('NODE_ENV', 'production');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (gate.available) {
      await getPgPool().query('DELETE FROM backup_runs');
      await removeTestAccounts();
    }
    await closeIntegrationClients();
  });

  it('is told to administrators once a day, from the day after the first account on', async () => {
    const admin = await testAccount('admin', 'Dewi');
    await testAccount('operator', 'Budi');
    await warnAboutMissingBackup();
    expect(await told()).toEqual([]);
    await getPgPool().query("UPDATE users SET created_at = NOW() - INTERVAL '27 hours' WHERE id = $1", [admin.id]);
    await warnAboutMissingBackup();
    await warnAboutMissingBackup();
    expect(await told()).toEqual([{ person: 'Dewi', body: expect.stringContaining('Belum pernah ada cadangan yang berhasil') }]);
  });

  it('is one that failed or is too old, and not one of last night', async () => {
    const admin = await testAccount('admin', 'Dewi');
    await getPgPool().query("UPDATE users SET created_at = NOW() - INTERVAL '40 days' WHERE id = $1", [admin.id]);
    await getPgPool().query("INSERT INTO backup_runs(ok, detail, finished_at) VALUES (TRUE, '', NOW() - INTERVAL '25 hours'), (FALSE, 'x', NOW())");
    await warnAboutMissingBackup();
    expect(await told()).toEqual([]);
    await getPgPool().query("UPDATE backup_runs SET finished_at = '2026-01-02T01:30:00+07' WHERE ok");
    await warnAboutMissingBackup();
    expect((await told())[0].body).toContain('02-01-2026 01.30 WIB');
    // Elsewhere nothing makes backups, and nobody needs to hear so.
    await getPgPool().query('DELETE FROM notifications');
    vi.stubEnv('NODE_ENV', 'development');
    await warnAboutMissingBackup();
    expect(await told()).toEqual([]);
  });
});
