import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { closeQueues, getQueue } from '../jobs/queues';
import { generateReport } from '../jobs/report-worker';
import { createApp } from '../server';
import { sendDueMails } from '../services/mail-outbox';
import { SYSTEM_FAILURE, failReport, mailUndelivered } from '../services/report-delivery-service';
import { purgeExpiredReportFiles } from '../services/report-file-service';
import { runDueSchedules } from '../services/report-schedule-service';
import { requeueLostReports } from '../services/report-service';
import { clearScopeCache } from '../services/scope-service';
import { initStorage, openReportObject } from '../services/storage-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';
import { startMailServer } from '../test-utils/mail-server';
import { admin as importer, importRows, regionId, resetRevenue } from '../test-utils/revenue-fixtures';

import type { Job } from 'bullmq';
import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { TestMailServer } from '../test-utils/mail-server';
import type { AppNotification } from '../types/notification';
import type { ReportJob, ReportJobData } from '../types/report';
import type { ReportSchedule, ReportScheduleOptions } from '../types/report-schedule';

/** What the worker does with a report, without the queue. */
const workOn = (jobId: string, attemptsMade = 2) => generateReport({ id: jobId, data: { jobId }, attemptsMade, opts: { attempts: 3 } } as unknown as Job<ReportJobData>);

describe('reports', () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  let mail: TestMailServer;
  let kudus: string;
  let surabaya: string;

  const api = <T>(who: TestAccount, method: string, path: string, body?: unknown) =>
    requestJson<T>(app.baseUrl, `/api${path}`, { method, headers: { Authorization: who.header, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const inbox = async (who: TestAccount) => (await api<{ data: AppNotification[] }>(who, 'GET', '/notifications')).body.data;
  const reportsOf = async (who: TestAccount) => (await api<{ data: ReportJob[] }>(who, 'GET', '/reports')).body.data;
  const fileOf = (who: TestAccount, jobId: string) => fetch(`${app.baseUrl}/api/reports/${jobId}/file`, { headers: { Authorization: who.header } });
  const ask = async (who: TestAccount, body: object = {}) =>
    (await api<{ data: ReportJob }>(who, 'POST', '/reports/export', { period: '2026-01', format: 'excel', regionIds: [kudus], ...body })).body.data.jobId;
  const sendMails = () => sendDueMails(mailUndelivered);

  const plan = (more: object = {}) => ({
    name: 'Rekap bulanan', cadence: 'monthly', day: 5, time: '07:30', timezone: 'Asia/Jakarta', recipients: ['kepala@contoh.go.id'], format: 'pdf', ...more,
  });
  const makeSchedule = async (who: TestAccount, more: object = {}) => {
    const answer = await api<{ data: ReportSchedule; error?: string }>(who, 'POST', '/report-schedules', plan({ recipients: [who.email], ...more }));
    expect(answer.body.error).toBeUndefined();
    return answer.body.data;
  };
  const scheduleOf = async (id: string) => (await getPgPool().query('SELECT enabled, next_run_at, last_status, last_error FROM report_schedules WHERE id = $1', [id])).rows[0];
  const makeDue = (id: string, at = '2026-02-05T00:30:00Z') => getPgPool().query('UPDATE report_schedules SET next_run_at = $2 WHERE id = $1', [id, at]);

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('REPORT_SCHEDULE_RECIPIENT_DOMAINS', '*.go.id');
    await initStorage();
    app = await listenApp(await createApp());
    mail = await startMailServer();
    [kudus, surabaya] = await Promise.all(['3319', '3578'].map(regionId));
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    mail.mood = 'accept';
    mail.received.length = 0;
    clearScopeCache();
    await removeTestAccounts();
    await resetRevenue();
    await getPgPool().query('DELETE FROM outgoing_mails');
    await getQueue('reports').obliterate({ force: true });
    await importRows([
      ['Kode BPS', 'Wilayah', 'Periode', 'Nominal'],
      ['3319', 'Kabupaten Kudus', '2026-01', 5e9], ['3578', 'Kota Surabaya', '2026-01', 7e9],
    ], importer);
  });
  afterAll(async () => {
    if (mail) await mail.close();
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) {
      await getQueue('reports').obliterate({ force: true });
      await resetRevenue();
    }
    await closeQueues();
    await closeIntegrationClients();
  });

  describe('that someone asks for', () => {
    it('belong to them, are announced, and are found by status', async () => {
      const [ani, budi, admin] = [await testAccount('viewer', 'Ani'), await testAccount('viewer', 'Budi'), await testAccount('admin', 'Siti')];
      const [done, waiting] = [await ask(ani), await ask(ani, { format: 'pdf' })];
      await workOn(done);
      expect((await reportsOf(ani)).map((job) => [job.jobId, job.status, job.fileAvailable])).toEqual([[waiting, 'queued', false], [done, 'completed', true]]);
      expect([await reportsOf(budi), (await reportsOf(admin)).length]).toEqual([[], 2]);
      expect((await api<{ data: ReportJob[] }>(ani, 'GET', '/reports?status=queued&limit=1')).body.data.map((job) => job.jobId)).toEqual([waiting]);
      expect((await api(budi, 'GET', `/reports/${done}`)).status).toBe(404);
      expect((await inbox(ani)).map((item) => [item.title, item.link])).toEqual([['Laporan Januari 2026 siap diunduh', `/reports?laporan=${done}`]]);
      expect([(await fileOf(ani, done)).status, (await fileOf(ani, waiting)).status, (await fileOf(budi, done)).status]).toEqual([200, 404, 404]);
      // A finished report is not made again when its job arrives twice.
      await workOn(done);
      expect(await inbox(ani)).toHaveLength(1);
    });

    it('may be about a locked month: a lock protects the figures, not reading them', async () => {
      const ani = await testAccount('viewer');
      await getPgPool().query("INSERT INTO fiscal_period_locks(period, locked_by) VALUES ('2026-01-01', 'it')");
      const jobId = await ask(ani);
      await workOn(jobId);
      expect((await reportsOf(ani))[0]).toMatchObject({ jobId, status: 'completed', summary: { gross: 5e9 } });
    });

    it('are tried again before anyone hears of a failure, which then names no internals', async () => {
      const ani = await testAccount('viewer');
      const jobId = await ask(ani);
      await getPgPool().query("UPDATE report_jobs SET amount_basis = 'gross', revenue_types = ARRAY['pkb'], period_from = 'rusak' WHERE id = $1", [jobId]);
      await expect(workOn(jobId, 0)).rejects.toThrow();
      expect((await reportsOf(ani))[0]).toMatchObject({ status: 'queued' });
      expect(await inbox(ani)).toEqual([]);
      await expect(workOn(jobId, 2)).rejects.toThrow();
      expect((await reportsOf(ani))[0]).toMatchObject({ status: 'failed', errorMessage: 'Laporan gagal dibuat karena gangguan sistem. Coba buat ulang.' });
      expect(await inbox(ani)).toMatchObject([{ title: expect.stringContaining('gagal dibuat') }]);
    });

    it('stay finished when a slower worker fails on the same one', async () => {
      const ani = await testAccount('viewer', 'Ani');
      const jobId = await ask(ani);
      // The first worker finishes while the second is still reading.
      await getPgPool().query("UPDATE report_jobs SET revenue_types = ARRAY['tidak-ada'] WHERE id = $1", [jobId]);
      const report = { id: jobId, requested_by: ani.id, schedule_id: null, from: '2026-01', to: '2026-01' };
      await workOn(jobId);
      await failReport(getPgPool(), report, 'x', 'penyimpanan tidak menjawab');
      expect((await reportsOf(ani))[0]).toMatchObject({ status: 'completed', fileAvailable: true });
      expect((await inbox(ani)).map((item) => item.title)).toEqual(['Laporan Januari 2026 siap diunduh']);
      const { rows } = await getPgPool().query("SELECT expires_at > NOW() + INTERVAL '29 days' AS long FROM report_jobs WHERE id = $1", [jobId]);
      expect(rows).toEqual([{ long: true }]);
    });

    it('are made again with the same choices, by whoever may see them', async () => {
      const [ani, budi] = [await testAccount('viewer', 'Ani'), await testAccount('viewer', 'Budi')];
      const jobId = await ask(ani, { reportType: 'rankings', amountBasis: 'net' });
      expect((await api(budi, 'POST', `/reports/${jobId}/repeat`)).status).toBe(404);
      const again = await api<{ data: ReportJob }>(ani, 'POST', `/reports/${jobId}/repeat`);
      expect([again.status, again.body.data]).toMatchObject([201, { status: 'queued', reportType: 'rankings', amountBasis: 'net', regionIds: [kudus], periodFrom: '2026-01' }]);
      expect(again.body.data.jobId).not.toBe(jobId);
      // Regions that are no longer theirs.
      await getPgPool().query("INSERT INTO user_region_scopes(user_sub, region_id, created_by) VALUES ($1, $2, 'it')", [ani.id, surabaya]);
      clearScopeCache();
      expect((await api(ani, 'POST', `/reports/${jobId}/repeat`)).status).toBe(403);
      expect(await reportsOf(ani)).toHaveLength(2);
    });

    it('count as failed when they keep vanishing with their server', async () => {
      const ani = await testAccount('viewer', 'Ani');
      const jobId = await ask(ani);
      for (let crash = 0; crash < 5; crash += 1) {
        await getPgPool().query("UPDATE report_jobs SET status = 'processing', updated_at = NOW() - INTERVAL '6 minutes' WHERE id = $1 AND status <> 'failed'", [jobId]);
        await (await getQueue('reports').getJob(jobId))?.remove();
        await requeueLostReports();
      }
      expect((await reportsOf(ani))[0]).toMatchObject({ status: 'failed', errorMessage: SYSTEM_FAILURE });
      expect(await getQueue('reports').getJob(jobId)).toBeUndefined();
    });

    it('are put back when the queue lost them', async () => {
      const ani = await testAccount('viewer');
      const [lost, waiting] = [await ask(ani), await ask(ani)];
      await getPgPool().query("UPDATE report_jobs SET updated_at = NOW() - INTERVAL '6 minutes'");
      await (await getQueue('reports').getJob(lost))!.remove();
      expect(await requeueLostReports()).toBe(1);
      expect(await Promise.all([lost, waiting].map(async (id) => (await getQueue('reports').getJob(id))?.data))).toEqual([{ jobId: lost }, { jobId: waiting }]);
    });

    it('lose their file after their time, but not their entry', async () => {
      const ani = await testAccount('viewer');
      const jobId = await ask(ani);
      await workOn(jobId);
      await purgeExpiredReportFiles();
      expect((await fileOf(ani, jobId)).status).toBe(200);
      await getPgPool().query("UPDATE report_jobs SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [jobId]);
      expect((await fileOf(ani, jobId)).status).toBe(404);
      await purgeExpiredReportFiles();
      expect(await openReportObject(`${jobId}.xlsx`)).toBeNull();
      expect((await reportsOf(ani))[0]).toMatchObject({ jobId, status: 'completed', fileAvailable: false });
    });
  });

  describe('on a schedule', () => {
    it('are made and sent once, whoever starts them and however often', async () => {
      const ani = await testAccount('operator', 'Ani');
      const schedule = await makeSchedule(ani, { recipients: [ani.email, 'kepala@bapenda.contoh.go.id', 'KEPALA@bapenda.contoh.go.id'] });
      expect(schedule).toMatchObject({ owner: { name: 'Ani' }, recipients: [ani.email, 'kepala@bapenda.contoh.go.id'], enabled: true, lastStatus: null });
      expect(await runDueSchedules()).toBe(0);
      await makeDue(schedule.id);
      const started = await Promise.all([runDueSchedules(new Date('2026-02-05T00:30:10Z')), runDueSchedules(new Date('2026-02-05T00:30:10Z')), runDueSchedules(new Date('2026-02-05T00:30:10Z'))]);
      expect(started.reduce((sum, n) => sum + n, 0)).toBe(1);
      expect((await scheduleOf(schedule.id)).next_run_at.toISOString()).toBe('2026-03-05T00:30:00.000Z');

      const [report] = await reportsOf(ani);
      expect(report).toMatchObject({ scheduleId: schedule.id, scheduleName: 'Rekap bulanan', periodFrom: '2026-01', periodTo: '2026-01', format: 'pdf', status: 'queued' });
      // The same moment again, as after a restart that forgot it.
      await makeDue(schedule.id);
      await runDueSchedules(new Date('2026-02-05T00:31:00Z'));
      expect(await reportsOf(ani)).toHaveLength(1);

      await workOn(report.jobId);
      await workOn(report.jobId);
      await Promise.all([sendMails(), sendMails()]);
      expect(mail.received.map((message) => [message.to, message.subject]).sort()).toEqual([[ani.email, '[Petakeu] Rekap bulanan: Januari 2026'], ['kepala@bapenda.contoh.go.id', '[Petakeu] Rekap bulanan: Januari 2026']].sort());
      expect(mail.received[0].raw).toMatch(/filename=laporan-petakeu-2026-01\.pdf/);
      expect(mail.received[0].raw).toContain('Rp 12.000.000.000');
      expect(await scheduleOf(schedule.id)).toMatchObject({ last_status: 'sent', last_error: null });
      // Those who get it by mail need no message in the app.
      expect(await inbox(ani)).toEqual([]);
    });

    it('report the month they were due for, however late they start', async () => {
      const ani = await testAccount('operator', 'Ani');
      const schedule = await makeSchedule(ani, { day: 31, time: '23:59' });
      // Due on the last evening of January, started in February.
      await makeDue(schedule.id, '2026-01-31T16:59:00Z');
      expect(await runDueSchedules(new Date('2026-01-31T17:00:05Z'))).toBe(1);
      expect((await reportsOf(ani))[0]).toMatchObject({ periodFrom: '2025-12' });
      expect((await scheduleOf(schedule.id)).next_run_at.toISOString()).toBe('2026-02-28T16:59:00.000Z');
      // Away for two months: each missed month is made up for.
      expect(await runDueSchedules(new Date('2026-04-02T00:00:00Z'))).toBe(2);
      expect((await reportsOf(ani)).map((job) => job.periodFrom).sort()).toEqual(['2025-12', '2026-01', '2026-02']);
    });

    it('keep a run that is due when something else about them changes', async () => {
      const ani = await testAccount('operator', 'Ani');
      const schedule = await makeSchedule(ani);
      await makeDue(schedule.id);
      await api(ani, 'PUT', `/report-schedules/${schedule.id}`, plan({ name: 'Nama baru', recipients: [ani.email] }));
      expect((await scheduleOf(schedule.id)).next_run_at.toISOString()).toBe('2026-02-05T00:30:00.000Z');
      await api(ani, 'PUT', `/report-schedules/${schedule.id}`, plan({ day: 6, recipients: [ani.email] }));
      expect((await scheduleOf(schedule.id)).next_run_at.getTime()).toBeGreaterThan(Date.now());
      expect(await api(ani, 'POST', '/report-schedules', plan({ recipients: [ani.email], templateId: randomUUID() }))).toMatchObject({ status: 400, body: { error: 'Templat laporan tidak ditemukan' } });
    });

    it('run once after the server was away for weeks', async () => {
      const ani = await testAccount('operator');
      const schedule = await makeSchedule(ani, { cadence: 'weekly', day: 1 });
      await makeDue(schedule.id, '2026-01-05T00:30:00Z');
      expect(await runDueSchedules(new Date('2026-02-04T09:00:00Z'))).toBe(1);
      expect((await scheduleOf(schedule.id)).next_run_at.toISOString()).toBe('2026-02-09T00:30:00.000Z');
      expect((await reportsOf(ani))[0]).toMatchObject({ periodFrom: '2026-02' });
    });

    it('follow the limits and the role that their owner has at that moment', async () => {
      const [ani, siti] = [await testAccount('operator', 'Ani'), await testAccount('admin', 'Siti')];
      const own = await makeSchedule(ani, { regionIds: [surabaya], format: 'excel' });
      const all = await makeSchedule(ani, { name: 'Semua wilayah', format: 'excel' });
      await getPgPool().query("INSERT INTO user_region_scopes(user_sub, region_id, created_by) VALUES ($1, $2, 'it')", [ani.id, kudus]);
      clearScopeCache();
      for (const schedule of [own, all]) await makeDue(schedule.id);
      expect(await runDueSchedules(new Date('2026-02-05T00:31:00Z'))).toBe(2);
      for (const report of await reportsOf(ani)) await workOn(report.jobId);
      const reports = await reportsOf(ani);
      // Everything means everything the owner may see now.
      expect(reports.find((report) => report.scheduleId === all.id)).toMatchObject({ status: 'completed', summary: { gross: 5e9, regions: 1 } });
      expect(reports.find((report) => report.scheduleId === own.id)).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('di luar cakupan') });
      expect(await scheduleOf(own.id)).toMatchObject({ last_status: 'failed', enabled: true });
      expect((await inbox(ani)).map((item) => item.title)).toEqual(['Laporan "Rekap bulanan" untuk Januari 2026 gagal dibuat']);

      await getPgPool().query("UPDATE users SET role = 'viewer' WHERE id = $1", [ani.id]);
      for (const schedule of [own, all]) await makeDue(schedule.id);
      expect(await runDueSchedules(new Date('2026-03-05T00:31:00Z'))).toBe(0);
      expect(await scheduleOf(all.id)).toMatchObject({ enabled: false, last_error: expect.stringContaining('tidak lagi berperan') });
      expect((await inbox(siti)).filter((item) => item.title.includes('dihentikan'))).toHaveLength(2);
    });

    it('tell their owner when a recipient is refused or the server cannot send', async () => {
      const ani = await testAccount('operator', 'Ani');
      const schedule = await makeSchedule(ani, { recipients: ['salah@contoh.go.id'] });
      expect((await api(ani, 'POST', `/report-schedules/${schedule.id}/run`)).status).toBe(202);
      await workOn((await reportsOf(ani))[0].jobId);
      mail.mood = 550;
      await sendMails();
      expect(await scheduleOf(schedule.id)).toMatchObject({ last_status: 'failed', last_error: expect.stringContaining('salah@contoh.go.id') });
      expect((await inbox(ani)).map((item) => item.title)).toEqual(['Laporan "Rekap bulanan" tidak sampai ke semua penerima']);

      // The allowed domains shrink after the schedule was saved.
      vi.stubEnv('REPORT_SCHEDULE_RECIPIENT_DOMAINS', '');
      await api(ani, 'POST', `/report-schedules/${schedule.id}/run`);
      await workOn((await reportsOf(ani))[0].jobId);
      expect(await scheduleOf(schedule.id)).toMatchObject({ last_status: 'failed', last_error: expect.stringContaining('salah@contoh.go.id karena domainnya tidak diizinkan lagi') });
      vi.stubEnv('REPORT_SCHEDULE_RECIPIENT_DOMAINS', '*.go.id');
    });

    it('are managed by their owner and by administrators', async () => {
      const [ani, budi, siti] = [await testAccount('operator', 'Ani', ['3319']), await testAccount('operator', 'Budi'), await testAccount('admin', 'Siti')];
      const schedule = await makeSchedule(ani);
      const path = `/report-schedules/${schedule.id}`;
      const names = async (who: TestAccount) => (await api<{ data: ReportSchedule[]; meta: ReportScheduleOptions }>(who, 'GET', '/report-schedules')).body;
      expect((await names(ani)).data.map((item) => item.name)).toEqual(['Rekap bulanan']);
      expect((await names(ani)).meta).toEqual({ mailConfigured: true, recipientDomains: ['*.go.id'] });
      expect([(await names(budi)).data, (await names(siti)).data.length]).toEqual([[], 1]);
      for (const [method, step] of [['PUT', ''], ['DELETE', ''], ['POST', '/run']]) expect((await api(budi, method, `${path}${step}`, plan())).status, method).toBe(404);

      // Regions are judged by the owner's limits, also when an administrator edits.
      for (const who of [ani, siti]) expect((await api(who, 'PUT', path, plan({ regionIds: [surabaya] }))).status).toBe(403);
      const changed = await api<{ data: ReportSchedule }>(siti, 'PUT', path, plan({ name: 'Rekap Kudus', regionIds: [kudus], enabled: false }));
      expect(changed.body.data).toMatchObject({ name: 'Rekap Kudus', enabled: false, owner: { name: 'Ani' } });
      await makeDue(schedule.id);
      expect(await runDueSchedules()).toBe(0);
      expect((await api(ani, 'DELETE', path)).status).toBe(204);
      expect((await names(ani)).data).toEqual([]);
    });

    it.each([
      [{ recipients: ['a@gmail.com'] }, 'tidak termasuk domain yang diizinkan'], [{ recipients: [] }, 'paling sedikit satu'], [{ recipients: ['bukan surel'] }, 'surel penerima tidak valid'],
      [{ recipients: Array.from({ length: 21 }, (_, n) => `a${n}@contoh.go.id`) }, 'Paling banyak 20'], [{ day: 32 }, 'antara 1 dan 31'], [{ cadence: 'weekly', day: 8 }, 'Senin sampai Minggu'],
      [{ time: '24:00' }, 'seperti 07:30'], [{ timezone: 'Europe/Paris' }, 'WIB, WITA, atau WIT'], [{ name: ' ' }, 'wajib diisi'],
    ])('refuse %o', async (wrong, message) => {
      const answer = await api<{ error: string }>(await testAccount('operator'), 'POST', '/report-schedules', plan(wrong));
      expect([answer.status, answer.body.error]).toEqual([400, expect.stringContaining(message)]);
    });

    it('keep running when one of them is broken', async () => {
      const ani = await testAccount('operator');
      const [broken, good] = [await makeSchedule(ani), await makeSchedule(ani, { name: 'Baik' })];
      await getPgPool().query("UPDATE report_schedules SET ranking_criterion = 'tidak-ada' WHERE id = $1", [broken.id]);
      for (const { id } of [broken, good]) await makeDue(id);
      expect(await runDueSchedules(new Date('2026-02-05T00:31:00Z'))).toBe(1);
      expect(await scheduleOf(broken.id)).toMatchObject({ last_status: 'failed', enabled: true });
      // Tried again after an hour, for the same month.
      await getPgPool().query("UPDATE report_schedules SET ranking_criterion = 'total' WHERE id = $1", [broken.id]);
      expect(await runDueSchedules(new Date('2026-02-05T01:00:00Z'))).toBe(0);
      expect(await runDueSchedules(new Date('2026-02-05T01:32:00Z'))).toBe(1);
      expect((await scheduleOf(broken.id)).next_run_at.toISOString()).toBe('2026-03-05T00:30:00.000Z');
    });
  });

  it('that do not exist are not found', async () => {
    const siti = await testAccount('admin');
    for (const path of [`/reports/${randomUUID()}`, `/reports/${randomUUID()}/file`]) expect((await api(siti, 'GET', path)).status).toBe(404);
    expect((await api(siti, 'DELETE', `/report-schedules/${randomUUID()}`)).status).toBe(404);
  });
});
