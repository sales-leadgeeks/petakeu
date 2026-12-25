import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { invalidateCaches } from '../db/redis';
import { createApp } from '../server';
import { refreshTargets } from '../services/revenue-read-model';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';
import { admin as importer, importRows, regionId, resetRevenue } from '../test-utils/revenue-fixtures';
import { addMonths, listMonths } from '../utils/period';

import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { AnalyticsOverview, ReportingMatrix } from '../types/analytics';
import type { Forecast } from '../types/forecast';
import type { ChoroplethResponse } from '../types/geo';

const HEADER = ['Kode BPS', 'Wilayah', 'Periode', 'Nominal', 'Target'];
const NAMES: Record<string, string> = { 3319: 'Kabupaten Kudus', 3320: 'Kabupaten Jepara', 3578: 'Kota Surabaya' };
const row = (code: string, period: string, amount: number, target: number | '' = '') => [code, NAMES[code], period, amount, target];

describe('analysis', () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let viewer: TestAccount;
  let jateng: string;
  const get = <T>(path: string, who: TestAccount | null = viewer) => requestJson<T>(app.baseUrl, `/api${path}`, { headers: who ? { Authorization: who.header } : {} });
  const map = async (query: string, who: TestAccount | null = viewer) => (await get<ChoroplethResponse>(`/geo/choropleth?${query}`, who)).body;
  const shown = (data: ChoroplethResponse) => data.features.filter((feature) => feature.properties.reported).map(({ properties }) => [properties.name, properties.value, properties.comparison?.percentage ?? null, properties.comparison?.reason ?? null]);

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    app = await listenApp(await createApp());
    jateng = await regionId('33');
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await removeTestAccounts();
    await resetRevenue();
    await invalidateCaches();
    viewer = await testAccount('viewer', 'Tono');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) await resetRevenue();
    await closeIntegrationClients();
  });

  it('goes from provinces to their kabupaten/kota, with sums that match', async () => {
    await importRows([HEADER, row('3319', '2026-05', 100), row('3320', '2026-05', 50), row('3578', '2026-05', 70)], importer);
    const provinces = await map('period=2026-05&level=1');
    expect(shown(provinces).map(([name, value]) => [name, value])).toEqual([['Jawa Tengah', 150], ['Jawa Timur', 70]]);
    expect(provinces.features.find((feature) => feature.id === jateng)?.properties).toMatchObject({ reportedRegencies: 2, expectedRegencies: 35 });
    const inside = await map(`period=2026-05&parent=${jateng}`);
    expect(inside.features).toHaveLength(35);
    expect(inside.metadata).toMatchObject({ parent: { id: jateng, name: 'Jawa Tengah' }, totals: { gross: 150, reportedRegencies: 2, expectedRegencies: 35 } });
    expect((await get<{ data: Array<{ regionId: string }> }>(`/defisitwatch/watchlist?periode=2026-05&provinceIds=${jateng}`)).body.data).toHaveLength(35);

    const surabaya = await regionId('3578');
    for (const wrong of [surabaya, '00000000-0000-4000-8000-000000000000']) expect((await get(`/geo/choropleth?period=2026-05&parent=${wrong}`)).status).toBe(404);
    // Someone limited to Kudus sees the province as theirs only as far as Kudus goes.
    const ani = await testAccount('operator', 'Ani', ['3319']);
    expect(shown(await map('period=2026-05&level=1', ani)).map(([, value]) => value)).toEqual([100]);
    expect((await map(`period=2026-05&parent=${jateng}`, ani)).features.map((feature) => feature.properties.name)).toEqual(['Kabupaten Kudus']);
    expect((await get(`/geo/choropleth?period=2026-05&parent=${await regionId('35')}`, ani)).status).toBe(403);
    // Visitors may drill down, without amounts.
    expect((await map(`period=2026-05&parent=${jateng}&cmp=yoy`, null)).metadata).toMatchObject({ public: true, parent: { name: 'Jawa Tengah' } });
    expect(JSON.stringify(await map(`period=2026-05&parent=${jateng}&cmp=yoy`, null))).not.toContain('comparison');
  });

  it('hands out the boundaries once, coarse for the country and exact for a province', async () => {
    const boundaries = async (query: string) => requestJson<{ data: Record<string, unknown> }>(app.baseUrl, `/api/geo/boundaries?${query}`, {});
    const { body: country, response } = await boundaries('level=2');
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(Object.keys(country.data)).toHaveLength(514);
    const { body: province } = await boundaries(`parent=${jateng}`);
    expect(Object.keys(province.data)).toHaveLength(35);
    const kudus = await regionId('3319');
    expect(JSON.stringify(province.data[kudus]).length).toBeGreaterThan(JSON.stringify(country.data[kudus]).length);
    expect(country.data[kudus]).toMatchObject({ type: expect.stringMatching(/Polygon$/) });
    expect((await boundaries(`parent=${kudus}`)).status).toBe(404);
    const figures = await map('period=2026-05&geometry=0');
    expect(figures.features).toHaveLength(514);
    expect(figures.features.every((feature) => feature.geometry === null)).toBe(true);
  });

  it('compares only what can be compared', async () => {
    await importRows([
      HEADER, row('3319', '2025-05', 80), row('3319', '2026-04', 50), row('3319', '2026-05', 100), row('3319', '2026-01', 60), row('3319', '2026-02', 60),
      row('3320', '2026-05', 50), row('3578', '2026-05', 70), row('3578', '2025-05', 0),
    ], importer);
    const yoy = await map('period=2026-05&cmp=yoy');
    expect(shown(yoy)).toEqual([['Kabupaten Jepara', 50, null, 'no_previous'], ['Kabupaten Kudus', 100, 25, null], ['Kota Surabaya', 70, null, 'previous_zero']]);
    expect((await map('period=2025-05')).features.find((feature) => feature.properties.name === 'Kota Surabaya')?.properties).toMatchObject({ value: 0, classIndex: -1, classLabel: 'Rp 0' });
    expect(yoy.metadata.comparison).toMatchObject({ mode: 'yoy', previous: { from: '2025-05', to: '2025-05' }, total: { current: 220, previous: 80, percentage: null, reason: 'different_regions', differing: 1 } });
    expect(shown(await map('period=2026-05&level=1&cmp=yoy'))).toEqual([['Jawa Tengah', 150, null, 'different_regions'], ['Jawa Timur', 70, null, 'previous_zero']]);
    expect(shown(await map('period=2026-05&cmp=qoq')).find(([name]) => name === 'Kabupaten Kudus')).toEqual(['Kabupaten Kudus', 100, 25, null]);
    expect((await get('/geo/choropleth?period=2026-05&cmp=wow')).status).toBe(400);

    const overview = (await get<{ data: AnalyticsOverview }>('/analytics/overview?period=2026-05&from=2026-05&to=2026-05&cmp=mom')).body.data;
    expect(overview.comparison).toMatchObject({ mode: 'mom', current: { from: '2026-05' }, previous: { from: '2026-04' }, total: { percentage: null, reason: 'different_regions' } });
    expect(overview.comparison.regions[0]).toMatchObject({ regionName: 'Kabupaten Kudus', percentage: 100 });
    expect(overview.kpis.momGrowth).toBeNull();
    expect(overview.crossProvinceComparison.find((province) => province.provinceName === 'Jawa Tengah')?.comparison).toMatchObject({ percentage: null, reason: 'different_regions' });
  });

  it('sums up the chosen months: received, target, missing reports and coverage of each province', async () => {
    await importRows([
      HEADER, row('3319', '2026-01', 100.1, 200), row('3319', '2026-02', 100.2, 200), row('3319', '2026-03', 0, 200), row('3320', '2026-01', 50), row('3578', '2026-02', 70, 100),
    ], importer);
    const { data } = (await get<{ data: AnalyticsOverview }>(`/analytics/overview?period=2026-04&from=2026-01&to=2026-04&provinceIds=${jateng}`)).body;
    expect(data.kpis).toMatchObject({ grossTotal: 250.3, reportingExpected: 35 * 4, reportingSubmitted: 4 });
    expect(data.targetVsActual).toMatchObject({ from: '2026-01', to: '2026-04', totalActual: 200.3, totalTarget: 600, achievementPercentage: 33.38 });
    expect(data.targetVsActual.regions.slice(0, 2).map((region) => [region.regionName, region.grossAmount])).toEqual([['Kabupaten Kudus', 200.3], ['Kabupaten Jepara', 50]]);
    // Exact sums; after the last report there is nothing to draw, not a flat line.
    expect(data.monthlyTrend.map((month) => month.cumulative)).toEqual([{ actual: 150.1, target: 200, targetedGross: 100.1 }, { actual: 250.3, target: 400, targetedGross: 200.3 }, { actual: 250.3, target: 600, targetedGross: 200.3 }, { actual: null, target: 600, targetedGross: null }]);
    expect(data.crossProvinceComparison).toMatchObject([{ provinceName: 'Jawa Tengah', grossAmount: 250.3, expectedReports: 140, submittedReports: 4, coveragePercentage: 2.86 }]);
    expect(data.kpis).toMatchObject({ reportsMissing: 136, reportsDelayed: 0, reportsPending: 0 });
    const { data: matrix } = (await get<{ data: ReportingMatrix }>(`/analytics/reporting-matrix?period=2026-04&from=2026-01&to=2026-04&provinceIds=${jateng}`)).body;
    expect(matrix.summary).toMatchObject({ expected: 140, reported: 4, missing: 136 });
    expect(matrix.regions.filter((region) => region.total !== null).map((region) => [region.regionName, region.total])).toEqual([['Kabupaten Jepara', 50], ['Kabupaten Kudus', 200.3]]);
  });

  it('flags amounts that are far from usual', async () => {
    const usual = listMonths(addMonths('2026-05', -8), '2026-04').flatMap((period, index) => [row('3319', period, 1000 + (index % 3) * 10), row('3320', period, 1000 + (index % 3) * 10)]);
    await importRows([HEADER, ...usual, row('3319', '2026-05', 9000), row('3320', '2026-05', 1015)], importer);
    const { features } = await map('period=2026-05');
    expect(features.filter((feature) => feature.properties.anomaly).map(({ properties }) => [properties.name, properties.anomaly])).toEqual([
      ['Kabupaten Kudus', expect.objectContaining({ direction: 'high', amount: 9000, usual: 1010, months: 8 })],
    ]);
    const overview = (await get<{ data: AnalyticsOverview }>('/analytics/overview?period=2026-05&from=2026-05&to=2026-05')).body.data;
    expect(overview.anomalies).toMatchObject([{ regionName: 'Kabupaten Kudus', provinceName: 'Jawa Tengah', direction: 'high' }]);
    expect(JSON.stringify(await map('period=2026-05', null))).not.toContain('anomaly');
  });

  it('projects the end of the year against the target of the whole year', async () => {
    const year = (code: string, value: number, count: number, amount: (month: number) => number, target?: number) =>
      Array.from({ length: 12 }, (_, month) => month).flatMap((month) => {
        const period = `${value}-${String(month + 1).padStart(2, '0')}`;
        return month < count ? [row(code, period, amount(month), target ?? '')] : target ? [] : [];
      });
    // Kudus: three times as much in the second half of every year.
    const season = (month: number) => (month < 6 ? 100 : 300);
    await importRows([HEADER, ...year('3319', 2024, 12, season), ...year('3319', 2025, 12, season), ...year('3319', 2026, 6, season), ...year('3320', 2026, 6, season)], importer);
    const setTargets = async (code: string, months: number) =>
      getPgPool().query(
        `INSERT INTO revenue_targets(region_id, period, revenue_type, target, created_by, updated_by)
         SELECT $1, make_date(2026, m, 1), 'setoran', 250, 'it', 'it' FROM generate_series(1, $2::int) m`, [await regionId(code), months]);
    await setTargets('3319', 12);
    await setTargets('3320', 6);
    await refreshTargets();
    const { data } = (await get<{ data: Forecast }>('/analytics/forecast?period=2026-06')).body;
    expect(data.regions).toMatchObject([
      { regionName: 'Kabupaten Jepara', target: null, projected: null, reason: 'incomplete_target' },
      { regionName: 'Kabupaten Kudus', toDate: 600, target: 3000, projected: 2400, low: 2400, high: 2400, usualShare: 25, years: [2024, 2025], error: 0, achievement: { projected: 80, low: 80, high: 80 }, reason: null },
    ]);
    expect(data).toMatchObject({ withoutTarget: 512, total: { regions: 1, projected: 2400, target: 3000, achievementPercentage: 80 } });
  });

  it('does not take a type that nobody has reported yet for zero, in projections and rankings', async () => {
    const typed = ['Kode BPS', 'Wilayah', 'Periode', 'Jenis', 'Nominal'];
    const of = (year: number, months: number, type: string) => Array.from({ length: months }, (_, month) => ['3319', 'Kabupaten Kudus', `${year}-${String(month + 1).padStart(2, '0')}`, type, 100]);
    await importRows([typed, ...[2024, 2025].flatMap((year) => [...of(year, 12, 'PKB'), ...of(year, 12, 'BPHTB')]), ...of(2026, 6, 'PKB'), ...of(2026, 1, 'BPHTB')], importer);
    await getPgPool().query(
      `INSERT INTO revenue_targets(region_id, period, revenue_type, target, created_by, updated_by)
       SELECT $1, make_date(2026, m, 1), type, 100, 'it', 'it' FROM generate_series(1, 12) m, unnest(ARRAY['pkb', 'bphtb']) type`, [await regionId('3319')]);
    await refreshTargets();
    const forecast = async (query = '') => (await get<{ data: Forecast }>(`/analytics/forecast?period=2026-06${query}`)).body.data.regions[0];
    expect(await forecast()).toMatchObject({ toDate: 700, target: 2400, projected: null, achievement: null, reason: 'missing_months', missing: ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06'] });
    expect(await forecast('&revenueTypes=pkb')).toMatchObject({ projected: 1200, target: 1200, reason: null });
    // Half a year with one type against half a year with two is no fall in revenue.
    const growth = async (query: string) => (await get<{ data: { rankings: Array<{ regionName: string; growthPercentage: number | null }> } }>(`/analytics/rankings?period=2026-06&from=2026-01&to=2026-06&rankingCriterion=total${query}`)).body.data.rankings.find((region) => region.regionName === 'Kabupaten Kudus')?.growthPercentage;
    expect(await growth('')).toBeNull();
    expect(await growth('&revenueTypes=pkb')).toBe(0);
  });
});
