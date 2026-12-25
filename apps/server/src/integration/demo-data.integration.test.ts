import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeDemoData } from '../cli/demo-data';
import { getPgPool } from '../db/postgres';
import { invalidateCaches } from '../db/redis';
import { DEMO_ACTOR } from '../services/demo-data';
import { getFreshness } from '../services/freshness-service';
import { readRevenue, readTargets } from '../services/integration-service';
import { loadReportContent } from '../services/report-content-service';
import { closeIntegrationClients, probeIntegrationInfrastructure } from '../test-utils/integration';
import { admin, importRows, resetRevenue } from '../test-utils/revenue-fixtures';
import { integrationRevenue, integrationTargets } from '../types/integration';

import type { IntegrationGate } from '../test-utils/integration';

describe('demo data', { timeout: 120_000 }, () => {
  let gate: IntegrationGate = { available: false };
  const count = async (sql: string) => (await getPgPool().query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${sql}`)).rows[0].n;

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await resetRevenue();
    await invalidateCaches();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (gate.available) await resetRevenue();
    await closeIntegrationClients();
  });

  it('goes the way of real files, says what it is, and is made once', async () => {
    expect(await makeDemoData('2026-05', 2)).toBe(2);
    const { rows } = await getPgPool().query('SELECT filename, u.status, w.status AS approval FROM uploads u JOIN approval_workflows w ON w.upload_id = u.id ORDER BY filename');
    expect(rows).toEqual([
      { filename: 'DATA-CONTOH-2026-04.xlsx', status: 'persisted', approval: 'published' },
      { filename: 'DATA-CONTOH-2026-05.xlsx', status: 'persisted', approval: 'under_review' },
    ]);
    expect(await count("staged_upload_rows WHERE status <> 'valid'")).toBe(0);
    expect(await count("(SELECT DISTINCT region_id FROM mv_payments_with_cut WHERE period = '2026-04-01') x")).toBeGreaterThan(470);
    expect(await count('mv_payments_with_cut WHERE gross_amount = 0')).toBeGreaterThan(0);
    expect(await count('revenue_targets')).toBeGreaterThan(3_000);
    // Visitors learn it too.
    for (const options of [{}, { publishedOnly: true }]) expect(await getFreshness(options)).toMatchObject({ demo: true });
    // So do other systems, with the figures themselves.
    const everywhere = { unrestricted: true, regionIds: [], provinceIds: [] };
    expect(integrationRevenue.parse(await readRevenue(everywhere, { period: '2026-04' }))).toMatchObject({ demo: true });
    expect(integrationTargets.parse(await readTargets(everywhere, { period: '2026-04' }))).toMatchObject({ demo: true });
    const { layout } = await loadReportContent({
      requested_by: DEMO_ACTOR, from: '2026-04', to: '2026-04', region_ids: [], province_ids: [], revenue_types: [], amount_basis: 'gross', ranking_criterion: 'total', report_type: 'full', template_id: null, branding: {},
    } as unknown as Parameters<typeof loadReportContent>[0]);
    expect(layout.title).toMatch(/^Data contoh: /);
    expect(await makeDemoData('2026-05', 2)).toBe(0);
  });

  it('stays away from production and from real figures', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(makeDemoData('2026-05', 1)).rejects.toThrow(/NODE_ENV=production/);
    vi.unstubAllEnvs();
    await importRows([['Kode BPS', 'Wilayah', 'Periode', 'Nominal'], ['3319', 'Kabupaten Kudus', '2026-05', 100]], admin);
    expect(await getFreshness()).not.toHaveProperty('demo');
    expect(await readRevenue({ unrestricted: true, regionIds: [], provinceIds: [] }, { period: '2026-05' })).not.toHaveProperty('demo');
    await expect(makeDemoData('2026-05', 1)).rejects.toThrow(/holds figures of somebody/);
    expect(await count(`uploads WHERE created_by = '${DEMO_ACTOR}'`)).toBe(0);
  });
});
