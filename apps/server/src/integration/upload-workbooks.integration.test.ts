import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getPgPool } from '../db/postgres';
import { stageRows } from '../services/staged-rows';
import { RegionDirectory } from '../services/region-directory';
import { readUploadFile } from '../services/upload-file';
import { parseUploadSheets } from '../services/upload-layout';
import { closeIntegrationClients, probeIntegrationInfrastructure } from '../test-utils/integration';

import type { IntegrationGate } from '../test-utils/integration';

/**
 * Workbooks as provincial agencies make them: letterhead, merged headings,
 * number lines, formulas with results, totals and a signature. Every figure is
 * compared, not only the number of rows.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nop', 'Des'];
type Cell = string | number | null | { formula: string; result: number };
type Figures = Record<string, [gross: number | null, target: number | null]>;

const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);
const formula = (result: number): Cell => ({ formula: 'SUM(A1:A2)', result });

describe('workbooks of agencies', () => {
  let gate: IntegrationGate = { available: false };
  let regions: { jateng: string[]; diy: string[] };
  let seed = 11;
  /** The same "random" rupiah in every run. */
  const amount = () => {
    seed = (seed * 16807) % 2147483647;
    return 2_000_000_000 + (seed % 40_000_000_000);
  };

  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    const named = async (prefix: string) =>
      (await getPgPool().query<{ name: string }>('SELECT name FROM regions WHERE level = 2 AND code_bps LIKE $1 ORDER BY code_bps', [`${prefix}%`])).rows.map((row) => row.name);
    regions = { jateng: await named('33'), diy: await named('34') };
  });
  beforeEach(({ skip }) => {
    if (!gate.available) skip(gate.reason);
  });
  afterAll(async () => {
    await closeIntegrationClients();
  });

  function sheet(book: ExcelJS.Workbook, name: string, titles: string[], width: number, rows: Cell[][]) {
    const target = book.addWorksheet(name);
    titles.forEach((title, index) => {
      target.getCell(index + 1, 1).value = title;
      target.mergeCells(index + 1, 1, index + 1, width);
    });
    rows.forEach((row, index) => row.forEach((value, column) => {
      if (value !== null) target.getCell(titles.length + 2 + index, column + 1).value = value;
    }));
    const end = titles.length + rows.length + 4;
    ['Semarang, 5 Oktober 2026', 'KEPALA BADAN PENGELOLA PENDAPATAN DAERAH', 'Pembina Utama Madya', 'NIP. 19680412 199403 2 005'].forEach((line, index) => {
      target.getCell(end + index, width - 1).value = line;
    });
    return target;
  }

  /** What an upload of the file would save, and the codes of everything the operator is told. */
  async function upload(book: ExcelJS.Workbook): Promise<{ figures: Figures; codes: string[]; excluded: number }> {
    const client = await getPgPool().connect();
    try {
      await client.query('BEGIN');
      const directory = await RegionDirectory.load(client);
      const inputs = parseUploadSheets(await readUploadFile(Buffer.from(await book.xlsx.writeBuffer())), (name) => directory.findByName(name).some((region) => region.level === 2));
      const { rows: [{ id }] } = await client.query<{ id: string }>(
        `INSERT INTO uploads(filename, mimetype, size_bytes, hash, status, created_by) VALUES ('uji.xlsx', 'x', 1, gen_random_uuid()::text, 'processing', 'it-buku') RETURNING id`,
      );
      await stageRows(client, id, inputs);
      const { rows } = await client.query<{ key: string; gross: string | null; target: string | null; excluded: boolean }>(
        `SELECT region_name || '|' || to_char(period, 'YYYY-MM') || '|' || revenue_type AS key, gross_amount AS gross, target_amount AS target, excluded
           FROM staged_upload_rows WHERE upload_id = $1`, [id]);
      const kept = rows.filter((row) => !row.excluded);
      const figures: Figures = {};
      for (const { key, gross, target } of kept) {
        // Target and revenue may come from two tables, but each of them only once.
        const [knownGross, knownTarget] = figures[key] ?? [null, null];
        expect([gross !== null && knownGross !== null, target !== null && knownTarget !== null], key).toEqual([false, false]);
        figures[key] = [gross === null ? knownGross : Number(gross), target === null ? knownTarget : Number(target)];
      }
      const findings = await client.query<{ code: string }>('SELECT DISTINCT code FROM upload_validation_findings WHERE upload_id = $1 ORDER BY code', [id]);
      return { figures, codes: findings.rows.map((row) => row.code), excluded: rows.length - kept.length };
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  it('one row per region and a column per month, half of the year reported', async () => {
    const expected: Figures = {};
    const rows = regions.jateng.map((name, index): Cell[] => {
      const months = MONTHS.map((_, month) => (month < 6 ? amount() : null));
      months.forEach((value, month) => { if (value !== null) expected[`${name}|2026-${String(month + 1).padStart(2, '0')}|pkb`] = [value, null]; });
      return [index + 1, name.replace('Kabupaten', 'Kab.'), ...months, formula(sum(months.map((value) => value ?? 0)))];
    });
    const totals = MONTHS.map((_, month) => formula(sum(rows.map((row) => (row[month + 2] as number | null) ?? 0))));
    const book = new ExcelJS.Workbook();
    sheet(book, 'PKB 2026', ['PEMERINTAH PROVINSI JAWA TENGAH', 'BADAN PENGELOLA PAJAK DAN RETRIBUSI DAERAH', 'Jl. Pemuda No. 1 Semarang 50142 Telp. (024) 3515514', 'REALISASI PENERIMAAN PAJAK KENDARAAN BERMOTOR (PKB) SE-JAWA TENGAH', 'TAHUN ANGGARAN 2026', '(dalam rupiah)'], 15, [
      ['No', 'Kabupaten/Kota', ...MONTHS, 'Jumlah'], Array.from({ length: 15 }, (_, index) => index + 1), ...rows, ['JUMLAH', null, ...totals],
    ]);
    expect(await upload(book)).toEqual({ figures: expected, codes: [], excluded: 0 });
  });

  it('the report of one month with running totals beside it', async () => {
    const expected: Figures = {};
    const rows = regions.jateng.map((name, index): Cell[] => {
      const [target, before, now] = [amount() * 12, amount(), amount()];
      expected[`${name}|2026-03|bbnkb`] = [now, null];
      return [index + 1, name, target, before, now, formula(before + now), formula(((before + now) / target) * 100)];
    });
    const totals = [2, 3, 4].map((column) => sum(rows.map((row) => row[column] as number)));
    const book = new ExcelJS.Workbook();
    const target = sheet(book, 'Maret', ['BADAN PENGELOLA PENDAPATAN DAERAH', 'LAPORAN REALISASI PENERIMAAN BBNKB', 'BULAN MARET TAHUN ANGGARAN 2026'], 7, [
      ['No', 'Kabupaten/Kota', 'Target', 'Realisasi', null, null, '%'], [null, null, null, 's.d. Bulan Lalu', 'Bulan Ini', 's.d. Bulan Ini'],
      ['1', '2', '3', '4', '5', '6=4+5', '7=6/3'], ...rows, [null, 'JUMLAH', ...totals, totals[1] + totals[2]],
    ]);
    [[5, 1, 6, 1], [5, 2, 6, 2], [5, 3, 6, 3], [5, 4, 5, 6], [5, 7, 6, 7]].forEach(([top, left, bottom, right]) => target.mergeCells(top, left, bottom, right));
    expect(await upload(book)).toEqual({ figures: expected, codes: ['target_ignored'], excluded: 0 });
  });

  it('a sheet for every type and one that adds them up', async () => {
    const expected: Figures = {};
    const totals = new Map(regions.jateng.map((name) => [name, [0, 0, 0]]));
    const book = new ExcelJS.Workbook();
    for (const type of ['PKB', 'BBNKB']) {
      sheet(book, type, [`REALISASI PENERIMAAN ${type}`, 'TAHUN 2026'], 5, [['No', 'Kab/Kota', 'Jan', 'Feb', 'Mar'], ...regions.jateng.map((name, index): Cell[] => {
        const months = [amount(), amount(), amount()];
        months.forEach((value, month) => {
          expected[`${name}|2026-0${month + 1}|${type.toLowerCase()}`] = [value, null];
          totals.get(name)![month] += value;
        });
        return [index + 1, name, ...months];
      })]);
    }
    sheet(book, 'REKAP', ['REKAPITULASI REALISASI PENERIMAAN PKB DAN BBNKB', 'TAHUN 2026'], 5, [['No', 'Kab/Kota', 'Jan', 'Feb', 'Mar'], ...regions.jateng.map((name, index): Cell[] => [index + 1, name, ...totals.get(name)!])]);
    expect(await upload(book)).toEqual({ figures: expected, codes: ['sheet_repeats'], excluded: 105 });

    // One figure that is nowhere else, and the operator has to look.
    book.getWorksheet('REKAP')!.getCell('C6').value = 1_234_567_890;
    const { excluded, codes } = await upload(book);
    expect({ excluded, codes }).toEqual({ excluded: 0, codes: ['total_beside_types', 'type_unclear'] });
  });

  it('several provinces with their totals, targets and revenue on sheets of their own', async () => {
    const expected: Figures = {};
    const provinces = [['PROVINSI JAWA TENGAH', regions.jateng], ['PROVINSI DI YOGYAKARTA', regions.diy]] as const;
    const table = (position: 0 | 1): Cell[][] => {
      let total = 0;
      const rows = provinces.flatMap(([province, names], number): Cell[][] => {
        const amounts = names.map(() => amount());
        total += sum(amounts);
        names.forEach((name, index) => {
          const key = `${name}|2026-02|pkb`;
          expected[key] = position === 0 ? [amounts[index], null] : [expected[key][0], amounts[index]];
        });
        return [[['I', 'II'][number], province, formula(sum(amounts))], ...names.map((name, index): Cell[] => [index + 1, name, amounts[index]])];
      });
      return [...rows, ['TOTAL', null, formula(total)]];
    };
    const book = new ExcelJS.Workbook();
    sheet(book, 'Realisasi', ['REALISASI PENERIMAAN PKB', 'BULAN FEBRUARI 2026'], 3, [['No', 'Kabupaten/Kota', 'Realisasi'], ...table(0)]);
    sheet(book, 'Target', ['TARGET PENERIMAAN PKB', 'BULAN FEBRUARI 2026'], 3, [['No', 'Kabupaten/Kota', 'Target'], ...table(1)]);
    expect(await upload(book)).toEqual({ figures: expected, codes: [], excluded: 0 });
  });

  it('target and revenue for each type of opsen beside their sum', async () => {
    const expected: Figures = {};
    const rows = regions.diy.map((name, index): Cell[] => {
      const [a, b, c, d] = [amount(), amount(), amount(), amount()];
      expected[`${name}|2026-05|pkb`] = [b, a];
      expected[`${name}|2026-05|bbnkb`] = [d, c];
      return [index + 1, name, a, b, (b / a) * 100, c, d, (d / c) * 100, a + c, b + d, 1];
    });
    const book = new ExcelJS.Workbook();
    const target = sheet(book, 'Opsen', ['REKAPITULASI TARGET DAN REALISASI OPSEN PAJAK DAERAH', 'BULAN MEI 2026'], 11, [
      ['No', 'Kabupaten/Kota', 'Opsen PKB', null, null, 'Opsen BBNKB', null, null, 'Jumlah'], [null, null, ...['Target', 'Realisasi', '%', 'Target', 'Realisasi', '%', 'Target', 'Realisasi', '%']], ...rows,
    ]);
    [[4, 1, 5, 1], [4, 2, 5, 2], [4, 3, 4, 5], [4, 6, 4, 8], [4, 9, 4, 11]].forEach(([top, left, bottom, right]) => target.mergeCells(top, left, bottom, right));
    expect(await upload(book)).toEqual({ figures: expected, codes: [], excluded: 0 });
  });
});
