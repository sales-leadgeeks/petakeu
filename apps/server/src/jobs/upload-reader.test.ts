import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { TOO_HARD, readUpload } from './upload-reader';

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

  it('gives up on a file that takes too long, and goes on', async () => {
    const slow = `wilayah;periode;nominal\n${'Kudus;2026-01;100\n'.repeat(30_000)}`;
    let ticks = 0;
    const clock = setInterval(() => { ticks += 1; }, 5);
    await expect(readUpload(csv(slow), { timeoutMs: 20 })).rejects.toThrow(TOO_HARD);
    clearInterval(clock);
    expect(ticks).toBeGreaterThan(1);
    expect(await readUpload(csv('wilayah;periode;nominal\nKudus;2026-01;100'))).toHaveLength(1);
  });

  it('gives up on a file that takes too much memory, and goes on', async () => {
    // By itself, without --max-old-space-size: that one counts for threads as well, instead of their own.
    const script = `
      const { readUpload } = require('./upload-reader');
      const csv = (text) => ({ content: Buffer.from(text), regions: [], aliases: [] });
      const large = 'wilayah;periode;nominal;ket\\n' + Array.from({ length: 34000 }, (_, row) => 'Wilayah ' + row + ';2026-01;100;' + 'x'.repeat(200) + row).join('\\n');
      (async () => {
        const first = await readUpload(csv(large), { memoryMb: Number(process.argv[1]) }).then((rows) => rows.length, (error) => error.message);
        const second = await readUpload(csv('wilayah;periode;nominal\\nKudus;2026-01;100'));
        console.log(JSON.stringify([first, second.length]));
        process.exit();
      })();`;
    const attempt = async (memoryMb: number) => {
      const { stdout } = await promisify(execFile)(process.execPath, ['--require', 'ts-node/register/transpile-only', '--eval', script, String(memoryMb)], { cwd: __dirname, env: { ...process.env, NODE_OPTIONS: '' } });
      return JSON.parse(stdout.trim().split('\n').at(-1)!);
    };
    expect(await attempt(50)).toEqual([TOO_HARD, 1]);
    expect(await attempt(400)).toEqual([34_000, 1]);
  });

  it('is not held up by a line made for slow patterns', async () => {
    const begin = Date.now();
    await readUpload(csv(`a;kode${'_'.repeat(5_000_000)}!\nwilayah;periode;nominal\nKudus;2026-01;100`)).catch(() => undefined);
    expect(Date.now() - begin).toBeLessThan(15_000);
  });
});
