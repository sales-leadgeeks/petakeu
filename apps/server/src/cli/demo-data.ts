import '../config/load-environment';

import { randomUUID } from 'node:crypto';

import ExcelJS from 'exceljs';

import { shutdownPg, getPgPool } from '../db/postgres';
import { shutdownRedis } from '../db/redis';
import { closeQueues } from '../jobs/queues';
import { processUpload, type UploadJobData } from '../jobs/upload-worker';
import { approveWorkflow, publishWorkflow, reviewWorkflow, submitUpload } from '../services/approval-service';
import { DEMO_ACTOR, demoMonth, demoMonths, type DemoRegion, type DemoRow } from '../services/demo-data';
import { initStorage, storeUploadObject } from '../services/storage-service';
import { confirmUpload } from '../services/upload-service';
import { PERIOD_PATTERN, addMonths, currentPeriod } from '../utils/period';

import type { Job } from 'bullmq';

/**
 * Fills an empty database with invented figures, to try Petakeu or to show it:
 * all regions, 24 months, with gaps, zeros, odd amounts and targets.
 *
 *   pnpm --filter @petakeu/server demo-data [--until 2026-11] [--months 24]
 *
 * The same month gives the same figures each time. They go the way of real
 * ones, as a workbook for each month that is read, checked, saved, approved and
 * published; the last month still waits for approval. The app then says on
 * every page that the figures are invented.
 *
 * Takes about a minute. It cannot be undone, so use a database of its own.
 */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const actor = { id: DEMO_ACTOR, role: 'admin' as const };

async function assertSafe(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('Not with NODE_ENV=production: invented figures have no place next to real ones');
  const { rows } = await getPgPool().query<{ real: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM uploads WHERE created_by IS DISTINCT FROM $1) OR EXISTS (SELECT 1 FROM payments p LEFT JOIN uploads u ON u.id = p.upload_id WHERE u.created_by IS DISTINCT FROM $1)
         OR EXISTS (SELECT 1 FROM revenue_targets WHERE upload_id IS NULL) AS real`, [DEMO_ACTOR],
  );
  if (rows[0].real) throw new Error('This database holds figures of somebody. Use an empty one');
}

async function workbookOf(rows: readonly DemoRow[]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'Petakeu, data contoh';
  const sheet = book.addWorksheet('Data contoh');
  sheet.addRow(['Kode BPS', 'Wilayah', 'Periode', 'Jenis', 'Nominal', 'Target', 'Sumber']);
  for (const row of rows) sheet.addRow([row.code, row.name, row.period, row.type, row.amount, row.target, 'Data contoh']);
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** What people do with a file, one after the other. */
async function importMonth(period: string, rows: readonly DemoRow[], publish: boolean): Promise<void> {
  const uploadId = randomUUID();
  const content = await workbookOf(rows);
  const key = `${uploadId}.xlsx`;
  await storeUploadObject(key, content, XLSX);
  await getPgPool().query(
    `INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status, created_by, storage_path) VALUES ($1::uuid, $2, $3, $4, $5, 'processing', $6, $7)`,
    [uploadId, `DATA-CONTOH-${period}.xlsx`, XLSX, content.length, `demo-${uploadId}`, DEMO_ACTOR, key],
  );
  await processUpload({ id: uploadId, data: { uploadId } } as unknown as Job<UploadJobData>);
  const { rows: warnings } = await getPgPool().query<{ id: string }>('SELECT id::text FROM upload_validation_findings WHERE upload_id = $1', [uploadId]);
  await confirmUpload(uploadId, actor, { acknowledgedWarningIds: warnings.map((warning) => warning.id) });
  const { id } = await submitUpload(uploadId, actor, period);
  if (!publish) return;
  await reviewWorkflow(id, actor, { notes: 'Data contoh' });
  await approveWorkflow(id, actor);
  await publishWorkflow(id, actor);
}

export async function makeDemoData(last: string, count = 24, say: (text: string) => void = () => undefined): Promise<number> {
  await assertSafe();
  await initStorage();
  const { rows: regions } = await getPgPool().query<DemoRegion>('SELECT code_bps AS code, name FROM regions WHERE level = 2 ORDER BY code_bps');
  if (regions.length === 0) throw new Error('There are no regions yet. Start the server once, or run "pnpm seed:regions"');
  const { rows: done } = await getPgPool().query<{ filename: string }>("SELECT filename FROM uploads WHERE created_by = $1 AND status = 'persisted'", [DEMO_ACTOR]);
  const known = new Set(done.map((upload) => upload.filename));
  let made = 0;
  for (const period of demoMonths(last, count)) {
    if (known.has(`DATA-CONTOH-${period}.xlsx`)) continue;
    const figures = demoMonth(regions, period, last);
    await importMonth(period, figures, period !== last);
    made += 1;
    say(`${period}: ${figures.length} rows`);
  }
  return made;
}

async function main(): Promise<void> {
  const option = (name: string, usual: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : usual);
  const last = option('--until', addMonths(currentPeriod(), -1));
  const count = Number(option('--months', '24'));
  if (!last || !PERIOD_PATTERN.test(last)) throw new Error('--until needs a month such as 2026-11');
  if (!Number.isInteger(count) || count < 1 || count > 120) throw new Error('--months needs a number from 1 to 120');
  const made = await makeDemoData(last, count, (text) => console.log(text));
  console.log(made > 0 ? `Done. ${made} months of invented figures until ${last}.` : 'They were there already.');
}

if (require.main === module) {
  main()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeQueues();
      await shutdownPg();
      await shutdownRedis();
    });
}
