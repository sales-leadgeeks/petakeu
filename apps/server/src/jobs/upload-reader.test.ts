import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { UploadParseError } from '../services/upload-file';

import { TOO_HARD, readUpload } from './upload-reader';
import { read } from './upload-reader-thread';

import type { ReadRequest } from './upload-reader';

const PLACES = { regions: [{ id: 'k', code: '3319', kemendagriCode: '33.19', name: 'Kabupaten Kudus', level: 2, parentId: null }], aliases: [] };
const csv = (text: string) => ({ content: Buffer.from(text), ...PLACES });

async function workbook(build: (sheet: ExcelJS.Worksheet) => void): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  build(book.addWorksheet('Data'));
  return Buffer.from(await book.xlsx.writeBuffer());
}

describe('reading uploads beside everything else', { timeout: 60_000 }, () => {
  it('gives the rows with their numbers and dates', async () => {
    const content = await workbook((sheet) => sheet.addRows([['Wilayah', 'Periode', 'Nominal'], ['Kab. Kudus', new Date(Date.UTC(2026, 0, 1)), 1_234_567.89]]));
    expect(await readUpload({ content, ...PLACES })).toEqual([expect.objectContaining({ regionRaw: 'Kab. Kudus', periodRaw: new Date(Date.UTC(2026, 0, 1)), grossRaw: 1_234_567.89 })]);
    expect(content.length).toBeGreaterThan(0);
  });

  it('explains what is wrong with a file, and reads the next one', async () => {
    await expect(readUpload(csv('ini;bukan\ntabel;apa'))).rejects.toThrow(/Judul kolom tidak dikenali/);
    expect(await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100'))).toHaveLength(1);
  });

  const slow = `wilayah;periode;nominal\n${'Kudus;2026-01;100\n'.repeat(30_000)}`;

  it('lets everything else go on while it reads', async () => {
    let ticks = 0;
    const clock = setInterval(() => { ticks += 1; }, 5);
    const rows = await readUpload(csv(slow)).finally(() => clearInterval(clock));
    expect(rows).toHaveLength(30_000);
    // In this process it would be one or two: before the work, and after it.
    expect(ticks).toBeGreaterThan(5);
  });

  it('gives up on a file that takes too long, and goes on', async () => {
    await expect(readUpload(csv(slow), { timeoutMs: 20 })).rejects.toThrow(TOO_HARD);
    expect(await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100'))).toHaveLength(1);
  });

  it('gives up on a file that takes too much memory, and goes on', async () => {
    // By itself, without --max-old-space-size: that one counts for threads as well, instead of their own.
    const script = `
      const { readUpload } = require('./upload-reader');
      const csv = (text) => ({ content: Buffer.from(text), regions: [], aliases: [] });
      const large = 'wilayah;periode;nominal;ket\\n' + Array.from({ length: 34000 }, (_, row) => 'Wilayah ' + row + ';2026-01;100;' + 'x'.repeat(200) + row).join('\\n');
      (async () => {
        const small = csv('wilayah;periode;nominal\\nKudus;2026-01;100');
        const limits = { memoryMb: Number(process.argv[1]) };
        const first = await readUpload(csv(large), limits).then((rows) => rows.length, (error) => error.message);
        const [second, third] = [await readUpload(small, limits), await readUpload(small)];
        console.log(JSON.stringify([first, second.length, third.length]));
        process.exit();
      })();`;
    const attempt = async (memoryMb: number) => {
      const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--eval', script, String(memoryMb)], { cwd: __dirname, env: { ...process.env, NODE_OPTIONS: '' } });
      return JSON.parse(stdout.trim().split('\n').at(-1)!);
    };
    // The large file needs about 52 MB, a small one less than 20: it is the file that is refused, not the limit that is too low.
    expect(await attempt(30)).toEqual([TOO_HARD, 1, 1]);
    expect(await attempt(400)).toEqual([34_000, 1, 1]);
  });

  it('tells a file that cannot be read from a fault of its own', async () => {
    expect(await read(csv('wilayah;periode;nominal\nKudus;2026-01;100'))).toEqual({ rows: [expect.objectContaining({ regionRaw: 'Kudus' })] });
    expect(await read(csv('ini;bukan\ntabel;apa'))).toEqual({ unusable: expect.stringContaining('Judul kolom tidak dikenali') });
    const broken = { ...csv('wilayah;periode;nominal\nKudus;2026-01;100'), regions: null } as unknown as ReadRequest;
    expect(await read(broken)).toEqual({ failed: expect.stringMatching(/TypeError[^]*region-directory/) });

    // Tried again as a job, instead of blaming the file.
    const fault = await readUpload(broken).catch((error: unknown) => error);
    expect(fault).toBeInstanceOf(Error);
    expect(fault).not.toBeInstanceOf(UploadParseError);
    expect(await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100'))).toHaveLength(1);
  });

  it('starts another thread when one ends while it waits', async () => {
    const { Worker } = await import('node:worker_threads');
    const waiting: InstanceType<typeof Worker>[] = [];
    const original = Worker.prototype.unref;
    Worker.prototype.unref = function unref() { waiting.push(this); return original.call(this); };
    try {
      await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100'));
    } finally {
      Worker.prototype.unref = original;
    }
    expect(waiting).toHaveLength(1);
    await waiting[0].terminate();
    expect(await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100'))).toHaveLength(1);
  });

  it.each([
    ['of memory, which is the file\'s fault', 'ERR_WORKER_OUT_OF_MEMORY', UploadParseError, TOO_HARD],
    ['for another reason, which is not', undefined, Error, 'Error: something broke'],
  ])('says so when the thread ends because %s', async (_why, code, kind, message) => {
    const { Worker } = await import('node:worker_threads');
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function postMessage() { this.emit('error', Object.assign(new Error('something broke'), { code })); };
    const fault = await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100')).catch((error: unknown) => error).finally(() => { Worker.prototype.postMessage = original; });
    expect((fault as Error).constructor).toBe(kind);
    expect((fault as Error).message).toContain(message);
    expect(await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100'))).toHaveLength(1);
  });

  it('is not held up by a line made for slow patterns', async () => {
    const begin = Date.now();
    await readUpload(csv(`a;kode${'_'.repeat(5_000_000)}!\nwilayah;periode;nominal\nKudus;2026-01;100`)).catch(() => undefined);
    expect(Date.now() - begin).toBeLessThan(15_000);
  });
});
