import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPgPool } from '../db/postgres';
import { closeQueues, getQueue } from '../jobs/queues';
import { processUpload, type UploadJobData } from '../jobs/upload-worker';
import { createApp } from '../server';
import { mailUndelivered } from '../services/report-delivery-service';
import { initStorage, storeUploadObject } from '../services/storage-service';
import { requeueLostUploads } from '../services/upload-service';
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, requestJson, testAccount } from '../test-utils/integration';
import { resetRevenue } from '../test-utils/revenue-fixtures';

import type { Job } from 'bullmq';
import type { AppServer, IntegrationGate, TestAccount } from '../test-utils/integration';
import type { FailedWork, FailedWorkKind } from '../types/failed-work';
import type { AppNotification } from '../types/notification';

const read = (uploadId: string, attemptsMade = 2) => processUpload({ id: uploadId, data: { uploadId }, attemptsMade, opts: { attempts: 3 } } as unknown as Job<UploadJobData>);
const CSV = 'Kode BPS,Wilayah,Periode,Nominal\n3319,Kabupaten Kudus,2026-01,5000000000\n';

describe('work that failed because of the system', () => {
  let gate: IntegrationGate = { available: false };
  let app: AppServer;
  const api = <T = { error: string }>(who: TestAccount, method: string, path = '') => requestJson<T>(app.baseUrl, `/api/failed-work${path}`, { method, headers: { Authorization: who.header } });
  const list = async (who: TestAccount) => (await api<{ data: FailedWork[]; meta: { waiting: Record<FailedWorkKind, number> } }>(who, 'GET')).body;
  const one = async (sql: string, id: string) => (await getPgPool().query(sql, [id])).rows[0] as Record<string, unknown>;
  const inbox = async (who: TestAccount) =>
    (await requestJson<{ data: AppNotification[] }>(app.baseUrl, '/api/notifications', { headers: { Authorization: who.header } })).body.data;
  const newUpload = async (owner: TestAccount, key: string, hash: string = randomUUID()) =>
    (await getPgPool().query<{ id: string }>("INSERT INTO uploads(filename, mimetype, size_bytes, hash, storage_path, created_by) VALUES ('setoran.csv', 'text/csv', 10, $1, $2, $3) RETURNING id::text", [hash, key, owner.id])).rows[0].id;
  const newMail = async (status: string) =>
    (await getPgPool().query<{ id: string }>("INSERT INTO outgoing_mails(kind, recipient, subject, paragraphs, status, attempts, last_error, claimed_at) VALUES ('uji', 'a@contoh.go.id', 'Uji', ARRAY['Halo'], $1, 6, 'ECONNREFUSED', NOW()) RETURNING id::text", [status])).rows[0].id;

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    vi.stubEnv('AUTH_DISABLED', 'false');
    await initStorage();
    app = await listenApp(await createApp());
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    await removeTestAccounts();
    await resetRevenue();
    await getPgPool().query('DELETE FROM outgoing_mails');
    await Promise.all([getQueue('uploads'), getQueue('reports')].map((queue) => queue.obliterate({ force: true })));
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) await closeServer(app.server);
    if (gate.available) {
      await Promise.all([getQueue('uploads'), getQueue('reports')].map((queue) => queue.obliterate({ force: true })));
      await resetRevenue();
    }
    await closeQueues();
    await closeIntegrationClients();
  });

  it('is announced once a day, listed with its cause, and succeeds after another try', async () => {
    const [ani, siti] = [await testAccount('operator', 'Ani'), await testAccount('admin', 'Siti')];
    const key = `${randomUUID()}.csv`;
    await storeUploadObject(key, Buffer.from(CSV), 'text/csv');
    const [broken, unusable] = [await newUpload(ani, key), await newUpload(ani, `${randomUUID()}.csv`)];
    // The database cannot take the rows.
    await getPgPool().query("ALTER TABLE staged_upload_rows ADD CONSTRAINT it_full CHECK (row_number < 0) NOT VALID");
    try {
      await expect(read(broken, 0)).rejects.toThrow();
      expect((await list(siti)).data).toEqual([]);
      await expect(read(broken, 2)).rejects.toThrow();
    } finally {
      await getPgPool().query('ALTER TABLE staged_upload_rows DROP CONSTRAINT it_full');
    }
    // A file that is simply not there any more is nothing to try again.
    await read(unusable);

    const failed = await list(siti);
    expect(failed.data).toMatchObject([{ kind: 'upload', id: broken, title: 'setoran.csv', person: 'Ani', detail: expect.stringContaining('it_full'), mayHaveArrived: false }]);
    expect((await inbox(siti)).map((item) => [item.kind, item.link])).toEqual([['failure', '/admin/failed-work']]);
    expect(await inbox(ani)).toEqual([]);

    expect((await api(siti, 'POST', `/upload/${broken}/retry`)).status).toBe(204);
    expect((await api(siti, 'POST', `/upload/${broken}/retry`)).status).toBe(409);
    expect((await getQueue('uploads').getJob(broken))?.data).toEqual({ uploadId: broken });
    expect((await list(siti)).meta.waiting).toMatchObject({ upload: 1 });
    await read(broken, 0);
    expect(await one('SELECT status, row_count, system_failure, error_count FROM uploads WHERE id = $1', broken)).toMatchObject({ status: 'awaiting_confirmation', row_count: 1, system_failure: null, error_count: 0 });
  });

  it('cannot be tried again when the same file is on its way already, but can be dismissed', async () => {
    const [ani, siti] = [await testAccount('operator', 'Ani'), await testAccount('admin', 'Siti')];
    const hash = randomUUID();
    const first = await newUpload(ani, 'a.csv', hash);
    await getPgPool().query("UPDATE uploads SET status = 'failed', system_failure = 'x' WHERE id = $1", [first]);
    await newUpload(ani, 'b.csv', hash);
    expect(await api(siti, 'POST', `/upload/${first}/retry`)).toMatchObject({ status: 409, body: { error: expect.stringContaining('sudah diunggah lagi') } });
    expect((await api(siti, 'DELETE', `/upload/${first}`)).status).toBe(204);
    expect((await list(siti)).data).toEqual([]);
    expect(await one('SELECT status FROM uploads WHERE id = $1', first)).toEqual({ status: 'failed' });
  });

  it('includes mails; those that may have arrived are sent again only one by one', async () => {
    const siti = await testAccount('admin', 'Siti');
    await mailUndelivered(getPgPool(), { reportId: null, recipient: 'a@contoh.go.id', why: 'unreachable' });
    await mailUndelivered(getPgPool(), { reportId: null, recipient: 'b@contoh.go.id', why: 'unknown' });
    expect(await inbox(siti)).toHaveLength(1);
    const [failed, unknown] = [await newMail('failed'), await newMail('unknown')];
    expect(Object.fromEntries((await list(siti)).data.map((item) => [item.id, item.mayHaveArrived]))).toEqual({ [failed]: false, [unknown]: true });
    expect((await api<{ data: { started: number } }>(siti, 'POST', '/retry')).body.data).toEqual({ started: 1 });
    expect(await one('SELECT status, attempts FROM outgoing_mails WHERE id = $1', failed)).toEqual({ status: 'waiting', attempts: 0 });
    expect((await list(siti)).data.map((item) => item.id)).toEqual([unknown]);
    expect((await api(siti, 'DELETE', `/mail/${unknown}`)).status).toBe(204);
    expect(await one('SELECT status FROM outgoing_mails WHERE id = $1', unknown)).toEqual({ status: 'dismissed' });
    for (const path of [`/mail/${randomUUID()}`, '/mail/bukan-id', `/lain/${randomUUID()}`]) expect((await api(siti, 'DELETE', path)).status).toBeGreaterThanOrEqual(404);
  });

  it('also counts what keeps vanishing with the server it runs on', async () => {
    const [ani, siti] = [await testAccount('operator', 'Ani'), await testAccount('admin', 'Siti')];
    const upload = await newUpload(ani, 'a.csv');
    for (let crash = 0; crash < 5; crash += 1) {
      await getPgPool().query("UPDATE uploads SET status = 'processing', updated_at = NOW() - INTERVAL '6 minutes' WHERE id = $1 AND status <> 'failed'", [upload]);
      await (await getQueue('uploads').getJob(upload))?.remove();
      await requeueLostUploads();
    }
    expect((await list(siti)).data).toMatchObject([{ id: upload, detail: expect.stringContaining('berkali-kali') }]);
    // Another try starts counting anew.
    await api(siti, 'POST', `/upload/${upload}/retry`);
    expect(await one('SELECT status, requeues FROM uploads WHERE id = $1', upload)).toEqual({ status: 'queued', requeues: 0 });
  });
});
