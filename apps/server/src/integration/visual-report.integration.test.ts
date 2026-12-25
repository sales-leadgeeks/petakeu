import { createServer, type Server } from 'node:http';
import { inflateSync } from 'node:zlib';

import { chromium } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { closeQueues, getQueue } from '../jobs/queues';
import { generateReport } from '../jobs/report-worker';
import { createApp } from '../server';
import { signPrintToken } from '../services/report-content-service';
import { initStorage, openReportObject } from '../services/storage-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';
import { admin as importer, importRows, regionId, resetRevenue } from '../test-utils/revenue-fixtures';

import type { Job } from 'bullmq';
import type { BrowserServer } from 'playwright-core';
import type { AddressInfo } from 'node:net';
import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { PrintableReport } from '../types/printable-report';
import type { ReportJob, ReportJobData } from '../types/report';
import type { ReportTemplate } from '../types/report-template';

const workOn = (jobId: string) => generateReport({ id: jobId, data: { jobId }, attemptsMade: 0, opts: { attempts: 3 } } as unknown as Job<ReportJobData>);
/** A stand-in for the web app: it asks for the report with the token, as the real print page does. */
const PAGE = `<!doctype html><title>Laporan</title><body><script>
  fetch('https://luar.contoh.go.id/').catch(() => { document.body.dataset.outside = 'blocked' }).then(() =>
  fetch('/api/print/report', { headers: { Authorization: 'Bearer ' + location.hash.slice(1) } })).then((r) => r.json()).then(({ data }) => {
    document.body.innerHTML = '<svg viewBox="' + data.map.viewBox.join(' ') + '">' + data.map.regions.map((r) => '<path d="' + r.path + '"/>').join('') + '</svg><h1>' + data.layout.title + '</h1>';
    document.body.dataset.printState = document.body.dataset.outside ? 'ready' : 'failed';
  }).catch(() => { document.body.dataset.printState = 'failed' });
</script>`;

describe('reports drawn by a browser', { timeout: 60_000 }, () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let browser: BrowserServer;
  let web: Server;
  let kudus: string;
  let pageStatus = 200;

  const api = <T>(who: TestAccount | string, method: string, path: string, body?: unknown) =>
    requestJson<T>(app.baseUrl, `/api${path}`, { method, headers: { Authorization: typeof who === 'string' ? `Bearer ${who}` : who.header, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ask = async (who: TestAccount, body: object = {}) => api<{ data: ReportJob; error?: string }>(who, 'POST', '/reports/export', { period: '2026-01', format: 'pdf', regionIds: [kudus], ...body });
  const fileOf = async (jobId: string) => {
    const chunks: Buffer[] = [];
    for await (const chunk of (await openReportObject(`${jobId}.pdf`))!.stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('latin1');
  };
  /** All text streams of a PDF, unpacked. */
  const contents = (pdf: string) => [...pdf.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(([, stream]) => { try { return inflateSync(Buffer.from(stream, 'latin1')).toString('latin1'); } catch { return stream; } }).join('\n');

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    await initStorage();
    app = await listenApp(await createApp());
    web = createServer((request, response) => {
      if (request.url === '/api/print/report') {
        void fetch(`${app.baseUrl}${request.url}`, { headers: { Authorization: request.headers.authorization ?? '' } })
          .then(async (answer) => response.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(await answer.text()));
      } else response.writeHead(pageStatus, { 'Content-Type': 'text/html' }).end(pageStatus === 200 ? PAGE : 'rusak');
    });
    await new Promise<void>((resolve) => { web.listen(0, '127.0.0.1', resolve); });
    browser = await chromium.launchServer({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
    vi.stubEnv('PRINT_ORIGIN', `http://127.0.0.1:${(web.address() as AddressInfo).port}`);
    kudus = await regionId('3319');
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    pageStatus = 200;
    vi.stubEnv('PDF_BROWSER_URL', browser.wsEndpoint());
    await removeTestAccounts();
    await resetRevenue();
    await importRows([['Kode BPS', 'Wilayah', 'Periode', 'Nominal'], ['3319', 'Kabupaten Kudus', '2026-01', 5e9], ['3578', 'Kota Surabaya', '2026-01', 7e9]], importer);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await browser?.close();
    web?.close();
    if (app) await closeServer(app.server);
    if (gate.available) {
      await getQueue('reports').obliterate({ force: true });
      await resetRevenue();
    }
    await closeQueues();
    await closeIntegrationClients();
  });

  it('show the map, and reach nothing but the web app', async () => {
    const ani = await testAccount('viewer', 'Ani');
    const { jobId } = (await ask(ani)).body.data;
    await workOn(jobId);
    const pdf = await fileOf(jobId);
    expect(pdf).toContain('Skia/PDF');
    expect(contents(pdf).length).toBeGreaterThan(2_000);
  });

  it('fall back to the plain file when the page is broken or no browser answers', async () => {
    const ani = await testAccount('viewer', 'Ani');
    for (const breakIt of [() => { pageStatus = 503; }, () => vi.stubEnv('PDF_BROWSER_URL', 'ws://127.0.0.1:9/')]) {
      breakIt();
      const { jobId } = (await ask(ani)).body.data;
      await workOn(jobId);
      const pdf = await fileOf(jobId);
      expect(pdf.slice(0, 5)).toBe('%PDF-');
      expect(pdf).not.toContain('Skia/PDF');
      expect((await getPgPool().query('SELECT status FROM report_jobs WHERE id = $1', [jobId])).rows).toEqual([{ status: 'completed' }]);
    }
  });

  it('are given to the print page only while they are being made, and only the regions their maker may see', async () => {
    const [ani, siti] = [await testAccount('operator', 'Ani', ['3319']), await testAccount('admin', 'Siti')];
    const { jobId } = (await ask(ani)).body.data;
    const print = (token: string) => api<{ data: PrintableReport }>(token, 'GET', '/print/report');
    expect((await print(signPrintToken(jobId))).status).toBe(404);
    await getPgPool().query("UPDATE report_jobs SET status = 'processing', region_ids = '{}' WHERE id = $1", [jobId]);
    const { status, body } = await print(signPrintToken(jobId));
    expect(status).toBe(200);
    expect(body.data.regions.map((region) => region.regionName)).toEqual(['Kabupaten Kudus']);
    expect(body.data.map?.regions.map((region) => [region.name, region.classIndex])).toEqual([['Kabupaten Kudus', 0]]);
    expect(body.data.query).toEqual({ from: '2026-01', to: '2026-01', amountBasis: 'gross', rankingCriterion: 'total', limited: true });
    expect(JSON.stringify(body)).not.toContain('Surabaya');
    // An access token opens nothing here, and a print token nothing elsewhere.
    expect((await print(siti.header.replace('Bearer ', ''))).status).toBe(404);
    expect((await api(signPrintToken(jobId), 'GET', '/reports')).status).toBe(401);
  });

  it('follow a template, which viewers cannot use', async () => {
    const [siti, tono] = [await testAccount('admin', 'Siti'), await testAccount('viewer', 'Tono')];
    await getPgPool().query("DELETE FROM report_templates WHERE name = 'Uji cetak'");
    const template = await api<{ data: ReportTemplate }>(siti, 'POST', '/report-templates', {
      name: 'Uji cetak', description: null, layout: [{ id: '1', type: 'custom-text', title: 'Pengantar', text: 'Halo' }, { id: '2', type: 'heatmap-snapshot', title: 'Peta' }],
      branding: { documentTitle: 'Laporan Bupati', instansiName: 'BPKAD', pejabatName: '', pejabatNIP: '', includeAnnexes: false },
    });
    expect(template.status).toBe(201);
    const { data: list } = (await api<{ data: object[] }>(siti, 'GET', '/report-templates')).body;
    expect(list).toContainEqual({ id: template.body.data.id, name: 'Uji cetak', description: null, isDefault: false, updatedAt: expect.any(String) });
    const templateId = template.body.data.id;
    expect((await ask(tono, { templateId })).status).toBe(403);
    expect((await ask(siti, { templateId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    // Someone who may no longer use templates cannot get one by repeating an old report either.
    const old = (await ask(tono)).body.data.jobId;
    await getPgPool().query('UPDATE report_jobs SET template_id = $2 WHERE id = $1', [old, templateId]);
    expect((await api(tono, 'POST', `/reports/${old}/repeat`)).status).toBe(403);
    const { jobId } = (await ask(siti, { templateId })).body.data;
    await getPgPool().query("UPDATE report_jobs SET status = 'processing' WHERE id = $1", [jobId]);
    const { layout } = (await api<{ data: PrintableReport }>(signPrintToken(jobId), 'GET', '/print/report')).body.data;
    expect(layout).toMatchObject({ title: 'Laporan Bupati', letterhead: { organization: 'BPKAD' }, sections: [{ kind: 'text', text: 'Halo' }, { kind: 'map' }], signature: null });
    // A template that is deleted afterwards leaves a report of the usual kind.
    await api(siti, 'DELETE', `/report-templates/${templateId}`);
    await getPgPool().query("UPDATE report_jobs SET status = 'queued' WHERE id = $1", [jobId]);
    await workOn(jobId);
    expect(await fileOf(jobId)).toContain('Skia/PDF');
  });
});
