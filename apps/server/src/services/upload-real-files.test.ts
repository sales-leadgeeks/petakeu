import { readFileSync } from 'node:fs';
import path from 'node:path';

import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { readUploadFile, type CellValue } from './upload-file';
import { normalizePeriod, parseUploadSheets } from './upload-layout';
import { typesMentioned } from './revenue-type-names';

import type { ParsedUploadRow } from './upload-layout';

/**
 * Shapes of files that agencies really send, each of which was once misread.
 * Every one of them must be read right, refused, or lead to a warning.
 */

type Cells = readonly CellValue[];
const read = (rows: readonly Cells[], name = 'Sheet1') => parseUploadSheets([{ name, rows: rows.map((row) => [...row]) }]);
const NAMES = ['Kudus', 'Jepara', 'Demak', 'Pati', 'Blora', 'Malang', 'Kota Malang', 'Kab. Malang'];
/** With the list of regions, as the worker reads files. */
const readKnown = (rows: readonly Cells[], name = 'Sheet1') => parseUploadSheets([{ name, rows: rows.map((row) => [...row]) }], (value) => NAMES.includes(value));
const facts = (rows: readonly ParsedUploadRow[]) => rows.map((row) => [row.regionRaw, normalizePeriod(row.periodRaw), row.grossRaw, row.targetRaw]);
const codes = (rows: readonly ParsedUploadRow[]) => (rows[0]?.notices ?? []).map((notice) => notice.code);
const T = 'REALISASI TAHUN 2026';
const JANUARY = 'REALISASI PKB BULAN JANUARI 2026';

describe('workbooks that other programs wrote', () => {
  it('are read with their comments, charts, pictures, tables, links and lists', async () => {
    // From openpyxl, with two sheets that have all of these.
    const sheets = await readUploadFile(readFileSync(path.join(__dirname, '../test-utils/files/openpyxl.xlsx')));
    expect(facts(parseUploadSheets(sheets))).toEqual([
      ['Kabupaten Kudus', '2026-01', 1_250_000, null], ['Kabupaten Jepara', '2026-01', 0, null],
      ['Kabupaten Kudus', '2026-02', 1_250_000, null], ['Kabupaten Jepara', '2026-02', 0, null],
    ]);
  });
});

describe('nothing disappears silently', () => {
  it('keeps rows whose amount cannot be read, and reads "nihil" as a report', () => {
    const rows = read([
      [T], ['Kab/Kota', 'Jan', 'Feb'], ['Kudus', 5e9, 6e9], ['Jepara', '1,5 M', null], ['Demak', 'nihil', 'nihil'],
      ['Pati', '2.500.000.000 *)', null], ['Blora', '#REF!', null], ['Rembang', '5.000.000.000.', null], ['Grobogan', 'dua miliar', null],
      ['Keterangan', '*) angka sementara'], ['Sumber data: Bapenda'],
    ]);
    expect(rows.map((row) => [row.regionRaw, row.grossRaw])).toEqual([
      ['Kudus', 5e9], ['Kudus', 6e9], ['Jepara', '1,5 M'], ['Demak', 'nihil'], ['Demak', 'nihil'], ['Pati', '2.500.000.000 *)'],
      ['Blora', '#REF!'], ['Rembang', '5.000.000.000.'], ['Grobogan', 'dua miliar'],
    ]);
  });

  it('compares the total in the file with what was read', () => {
    const table = (total: CellValue): Cells[] => [[T], ['No', 'Kab/Kota', 'Jan', 'Feb'], [1, 'Kudus', 5e9, 6e9], [2, 'Jepara', 1e9, 2e9], ['', 'J U M L A H', total, 8e9]];
    expect(codes(read(table(6e9)))).toEqual([]);
    const [row] = read(table(9e9));
    expect(row.notices).toMatchObject([{ code: 'total_mismatch', message: expect.stringMatching(/"Jan": tertulis Rp 9\.000\.000\.000, terbaca Rp 6\.000\.000\.000/) }]);
    // Subtotals, and amounts that were rounded to millions one by one.
    expect(codes(read([[T], ['(dalam jutaan rupiah)'], ['Kab/Kota', 'Jan'], ['Kudus', 1], ['Jepara', 1], ['Sub Total', 3], ['Demak', 5], ['Sub Total', 5], ['Jumlah', 8]]))).toEqual(['amount_scaled']);
    // Not when the amounts show their decimals.
    expect(codes(read([[T], ['(dalam miliar rupiah)'], ['Kab/Kota', 'Jan'], ['Kudus', 5.25], ['Jepara', 6.5], ['Jumlah', 13]]))).toEqual(['amount_scaled', 'total_mismatch']);
  });

  it('names figures without a heading, in rows it cannot place, and in what Excel hides', async () => {
    expect(() => read([[T], ['Kab/Kota', 'Februari'], ['Kudus', 100e6, 90e6]])).toThrow(/tidak berjudul/);
    const [stray] = read([[JANUARY], ['Kab/Kota', 'Realisasi', '%'], ['Kudus', 50e6, 80, 77e6]]);
    expect(stray.notices).toContainEqual(expect.objectContaining({ code: 'column_ignored', message: expect.stringContaining('kolom D tanpa judul') }));

    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Januari 2026');
    sheet.addRows([['Kab/Kota', 'Realisasi', 'Realisasi'], ['Kudus', 1e6, 5e9], ['Jepara', 1e6, 6e9], ['Demak', 1e6, 7e9]]);
    sheet.getColumn(2).hidden = true;
    sheet.getRow(3).hidden = true;
    const secret = book.addWorksheet('Lama', { state: 'hidden' });
    secret.addRows([['Kudus', 1e9], ['Jepara', 1e9]]);
    const rows = parseUploadSheets(await readUploadFile(Buffer.from(await book.xlsx.writeBuffer())));
    expect(rows.map((row) => [row.regionRaw, row.grossRaw])).toEqual([['Kudus', 5e9], ['Demak', 7e9]]);
    expect(rows[0].notices).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'hidden_ignored', message: expect.stringMatching(/1 baris \(mulai baris 3\) dan kolom B/) }),
      expect.objectContaining({ code: 'sheet_ignored', message: expect.stringMatching(/"Lama".*disembunyikan/) }),
    ]));
  });

  it('reads sheets that were added to our own export, and skips a summary without months', () => {
    const rows = parseUploadSheets([
      { name: 'Ringkasan', rows: [['Wilayah', 'Periode', 'Nominal'], ['Kudus', '2026-01', 9]] },
      { name: 'Data Impor', rows: [['region_name', 'period', 'gross_amount'], ['Kudus', '2026-01', 5e9]] },
      { name: 'BBNKB', rows: [['Wilayah', 'Periode', 'Nominal'], ['Kudus', '2026-01', 7e9]] },
      { name: 'Rekap', rows: [['Kab/Kota', 'Jumlah'], ['Kudus', 12e9], ['Jepara', 1e9]] },
    ]);
    expect(rows.map((row) => row.grossRaw)).toEqual([5e9, 7e9]);
    expect(rows[0].notices).toMatchObject([{ code: 'sheet_ignored', message: expect.stringMatching(/"Rekap".*bulannya tidak disebut/) }]);
  });

  it('marks lines of a CSV that a comma has cut, also when the rest is empty', () => {
    const csv = (header: string[], ...rows: string[][]) => parseUploadSheets([{ name: 'CSV', delimiter: ',', rows: [header, ...rows] }]).map((row) => Boolean(row.problem));
    expect(csv(['wilayah', 'periode', 'nominal', 'target', 'sumber'], ['Kudus', '2026-01', '1', '500', '000', '', ''], ['Jepara', '2026-01', '1500000', '', ''])).toEqual([true, false]);
    expect(csv(['wilayah', 'Jan 2026', 'Feb 2026', 'Mar 2026', 'Apr 2026'], ['Kudus', '1', '500', '000', ''], ['Jepara', '120', '135', '142', '99'])).toEqual([true, true, true, false, false, false, false]);
    expect(csv(['wilayah', 'periode', 'nominal'], ['Kudus', '2026-01', '1500000', '', ''])).toEqual([false]);
  });
});

describe('figures that are not the revenue of one month', () => {
  it.each<[string, Cells[], string?]>([
    ['running totals over the months', [[T], ['No', 'Kab/Kota', 'Realisasi s.d. Bulan', 'Realisasi s.d. Bulan', 'Realisasi s.d. Bulan'], ['No', 'Kab/Kota', 'Jan', 'Feb', 'Mar'], [1, 'Kudus', 5e9, 11e9, 18e9]]],
    ['a cumulative heading', [[T], ['Kab/Kota', 'Realisasi Kumulatif', 'Realisasi Kumulatif'], ['Kab/Kota', 'Jan', 'Feb'], ['Kudus', 5e9, 11e9]]],
    ['a cumulative sheet', [['Kab/Kota', 'Jan', 'Feb'], ['Kudus', 5e9, 11e9]], 'Kumulatif 2026'],
    ['only a running total', [['BULAN MARET 2026'], ['Kab/Kota', 'Realisasi s.d. Bulan Ini'], ['Kudus', 18e9]]],
    ['only quarters', [['TAHUN 2026'], ['Kab/Kota', 'Triwulan I', 'Triwulan II'], ['Kudus', 18e9, 20e9]]],
  ])('refuses %s', (_case, rows, name) => {
    expect(() => read(rows, name)).toThrow(/kumulatif|beberapa bulan|tidak dikenali/i);
  });

  it('takes "Bulan Ini" and leaves out what was before', () => {
    const rows = read([['REALISASI BULAN MARET 2026'], ['Kab/Kota', 'Target', 'Realisasi', 'Realisasi', 'Realisasi'], ['Kab/Kota', 'Target', 's.d. Bulan Lalu', 'Bulan Ini', 's.d. Bulan Ini'], ['Kudus', 60e9, 10e9, 5e9, 15e9]]);
    // The target beside running totals is that of the year.
    expect(facts(rows)).toEqual([['Kudus', '2026-03', 5e9, null]]);
    expect(codes(rows)).toEqual(['target_ignored']);
  });

  it('reads percentages as percentages', () => {
    expect(facts(read([[JANUARY], ['No', 'Kab/Kota', 'Target', 'Realisasi', 'Realisasi'], ['No', 'Kab/Kota', 'Target', '%', '(Rp)'], [1, 'Kudus', 9e9, 45.5, 4e9]]))).toEqual([['Kudus', '2026-01', 4e9, 9e9]]);
    expect(facts(read([[JANUARY], ['Kab/Kota', 'Target (Rp)', 'Realisasi (Rp)', 'Realisasi (%)'], ['Kudus', 9e9, 4e9, 44]]))).toEqual([['Kudus', '2026-01', 4e9, 9e9]]);
    const months = read([[T], ['Kab/Kota', 'Januari', 'Januari', 'Januari', 'Februari', 'Februari', 'Februari'], ['Kab/Kota', 'Target', 'Realisasi', '%', 'Target', 'Realisasi', 'Selisih'], ['Kudus', 10e9, 5e9, 50, 11e9, 6e9, 5e9]]);
    expect(facts(months)).toEqual([['Kudus', '2026-01', 5e9, 10e9], ['Kudus', '2026-02', 6e9, 11e9]]);
    expect(codes(months)).toEqual([]);
  });

  it('gives each year its own column', () => {
    for (const rows of [
      [['REALISASI BULAN JANUARI'], ['Kab/Kota', 'Realisasi', null], [null, 'Tahun 2025', 'Tahun 2026'], ['Kudus', 4e9, 5e9]],
      [['BULAN JANUARI'], ['Kab/Kota', 'Realisasi 2025', 'Realisasi 2026'], ['Kudus', 4e9, 5e9]],
    ] as Cells[][]) {
      expect(facts(read(rows))).toEqual([['Kudus', '2025-01', 4e9, null], ['Kudus', '2026-01', 5e9, null]]);
    }
    expect(facts(read([['BULAN JANUARI'], ['Kab/Kota', 'Target 2026', 'Realisasi 2026'], ['Kudus', 9e9, 5e9]]))).toEqual([['Kudus', '2026-01', 5e9, 9e9]]);
  });

  it('refuses to choose between parts it does not know', () => {
    expect(() => read([[JANUARY], ['Kab/Kota', 'Pajak Rokok', 'Pajak Rokok', 'Dana Desa', 'Dana Desa'], ['Kab/Kota', 'Target', 'Realisasi', 'Target', 'Realisasi'], ['Kudus', 1e9, 2e9, 3e9, 4e9]])).toThrow(/tidak dikenali sebagai jenis/);
    const [row] = read([[JANUARY], ['Kab/Kota', 'Nominal', 'Setoran'], ['Kudus', 4e9, 5e9]]);
    expect(row).toMatchObject({ grossRaw: 5e9, notices: expect.arrayContaining([expect.objectContaining({ code: 'column_ignored', message: expect.stringContaining('"Nominal"') })]) });
  });

  it('reads targets and plans as targets', () => {
    for (const [title, name] of [['ANGGARAN KAS PENDAPATAN PKB TAHUN 2026'], ['RENCANA PENERIMAAN PKB TAHUN 2026'], [null, 'Target 2026']] as [string | null, string?][]) {
      const rows = read([[title], ['No', 'Kab/Kota', 'Jan'], [1, 'Kudus', 5e9]], name);
      expect(facts(rows)).toEqual([['Kudus', '2026-01', null, 5e9]]);
      expect(codes(rows)).toContain('read_as_target');
    }
    expect(facts(read([['LAPORAN REALISASI ANGGARAN PENDAPATAN TAHUN ANGGARAN 2026'], ['Kab/Kota', 'Jan'], ['Kudus', 5e9]]))).toEqual([['Kudus', '2026-01', 5e9, null]]);
  });
});

describe('units', () => {
  const table: Cells[] = [['Kab/Kota', 'Periode', 'Nominal'], ['Kudus', '2026-01', 5]];
  it.each([
    ["(dalam Rp'000)", 1e3], ["(Rp. '000)", 1e3], ['(x 1000)', 1e3], ['(Rp 1000)', 1e3], ['(dalam 1000 rupiah)', 1e3], ['Satuan: Rp 1000', 1e3], ['Ribuan', 1e3],
    ['(dalam jt)', 1e6], ['(jt Rp)', 1e6], ['(Rp x 1 juta)', 1e6], ['Jutaan', 1e6], ['(IDR million)', 1e6], ['(dalam M)', 1e9], ['(Rp Milyar)', 1e9],
    ['REALISASI DALAM RUPIAH T.A. 2026', 1], ['Keterangan: denda di atas 5 juta rupiah dilaporkan terpisah', 1], ['Tarif Rp 1.000 per lembar', 1], ['Program 1000 Desa', 1],
    ['Rekapitulasi (dalam rupiah)', 1], ['Rapat di dalam 1000 hari', 1],
  ])('%s multiplies by %d', (title, factor) => {
    expect(read([[title], ...table])[0].grossRaw).toBe(5 * factor);
    if (title !== 'Jutaan' && title !== 'Ribuan') expect(read([...table, [title]])[0].grossRaw).toBe(5 * factor);
  });

  it('apply to the column or table they stand with', () => {
    expect(read([['Kab/Kota', 'Periode', 'Nominal', 'Jumlah Penduduk (ribu)'], ['Kudus', '2026-01', 1.5e9, 900]])[0].grossRaw).toBe(1.5e9);
    expect(read([['(dalam jutaan rupiah)'], ...table, [], ['(dalam rupiah)'], ['Kab/Kota', 'Periode', 'Nominal'], ['Jepara', '2026-01', 2.5e6]]).map((row) => row.grossRaw)).toEqual([5e6, 2.5e6]);
    expect(facts(read([[T], ['Kab/Kota', 'Target (Rp juta)', 'Target (Rp juta)', 'Realisasi (Rp)', 'Realisasi (Rp)'], ['Kab/Kota', 'Jan', 'Feb', 'Jan', 'Feb'], ['Kudus', 5, 6, 4e6, 5e6]])))
      .toEqual([['Kudus', '2026-01', 4e6, 5e6], ['Kudus', '2026-02', 5e6, 6e6]]);
    // "(Rp)" on its own names the currency; the title says how to count.
    expect(read([['(dalam jutaan rupiah)'], ['Kab/Kota', 'Periode', 'Nominal (Rp)'], ['Kudus', '2026-01', 5]])[0].grossRaw).toBe(5e6);
  });
});

describe('months and years', () => {
  it.each<[string, Cells[], string | undefined, string[]]>([
    ['a print date', [['REALISASI PKB TAHUN 2026'], ['Dicetak: 5 Februari 2026']], 'Januari', ['2026-01']],
    ['the first and last day', [['PENERIMAAN TANGGAL 1 S.D. 31 JANUARI 2026']], undefined, ['2026-01']],
    ['"se-" for "throughout"', [['REALISASI PKB KABUPATEN/KOTA SE-JAWA TENGAH TAHUN 2026']], 'Rekap 2025 Februari', ['2026-02']],
    ['a circular', [['Sesuai SE Mendagri No. 5 Tahun 2024'], ['Januari 2026']], undefined, ['2026-01']],
  ])('are not confused by %s', (_case, titles, name, expected) => {
    expect(read([...titles, ['Kab/Kota', 'Realisasi'], ['Kudus', 5e9]], name).map((row) => row.periodRaw)).toEqual(expected);
  });

  it('stay the same after a signature between two pages', () => {
    const page = (region: string): Cells[] => [['Kab/Kota', 'Realisasi'], [region, 5e9]];
    expect(read([['BULAN JANUARI 2026'], ...page('Kudus'), [], ['Semarang, 5 Februari 2026'], ...page('Jepara')]).map((row) => row.periodRaw)).toEqual(['2026-01', '2026-01']);
  });

  it('warn about "per 31 Desember", which usually covers the year', () => {
    const rows = read([['REALISASI PER 31 DESEMBER 2026'], ['Kab/Kota', 'Realisasi'], ['Kudus', 5e9]]);
    expect(rows[0].periodRaw).toBe('2026-12');
    expect(codes(rows)).toContain('maybe_cumulative');
  });

  it('come from the row when it has a year', () => {
    expect(read([['BULAN JANUARI 2026'], ['Kab/Kota', 'Tahun', 'Realisasi'], ['Kudus', 2025, 5e9], ['Jepara', 2026, 5e9]]).map((row) => row.periodRaw)).toEqual(['2025-01', '2026-01']);
    expect(read([['Kab/Kota', 'Tahun', 'Realisasi'], ['Kudus', 2025, 5e9]], 'Januari')[0].periodRaw).toBe('2025-01');
  });

  it('are refused when Excel may have dropped a zero', () => {
    expect(normalizePeriod('2026.1')).toBeNull();
    expect(normalizePeriod('2026.10')).toBe('2026-10');
    expect(normalizePeriod('2026.2')).toBe('2026-02');
  });
});

describe('revenue types', () => {
  it('come from the line above their part of the table', () => {
    const rows = read([[T], ['No', 'Kab/Kota', 'Jan'], ['A.', 'PKB', null], [1, 'Kudus', 5e9], ['B. BBNKB'], [1, 'Kudus', 6e9], ['Jumlah', null, 6e9], ['C. Pajak Rokok'], [1, 'Kudus', 7e9]]);
    expect(rows.map((row) => [row.revenueTypeRaw, row.grossRaw])).toEqual([['pkb', 5e9], ['bbnkb', 6e9], ['Pajak Rokok', 7e9]]);
    const first = read([[JANUARY.replace('PKB ', '')], ['No', 'Kab/Kota', 'Realisasi'], ['PKB', null, null], [1, 'Kudus', 5e9]]);
    expect(first.map((row) => [row.regionRaw, row.revenueTypeRaw, row.grossRaw])).toEqual([['Kudus', 'pkb', 5e9]]);
    // Groups of regions are no types.
    expect(read([[T], ['No', 'Kab/Kota', 'Jan'], ['PKB'], ['I. KABUPATEN'], [1, 'Kudus', 5e9], ['II. KOTA'], [1, 'Kota Magelang', 6e9]]).map((row) => row.revenueTypeRaw)).toEqual(['pkb', 'pkb']);
  });

  it('may be written in full with the abbreviation behind it', () => {
    const rows = read([['Kab/Kota', 'Periode', 'Pajak Kendaraan Bermotor (PKB)', 'Bea Balik Nama Kendaraan Bermotor (BBNKB)'], ['Kudus', '2026-01', 5e9, 6e9]]);
    expect(rows.map((row) => row.revenueTypeRaw)).toEqual(['pkb', 'bbnkb']);
  });

  it('do not count a total among them', () => {
    const rows = read([['Kab/Kota', 'Bulan', 'Jenis Penerimaan', 'Realisasi'], ['Kudus', 'Jan 2026', 'PKB', 10e9], ['Kudus', 'Jan 2026', 'BBNKB', 20e9], ['Kudus', 'Jan 2026', 'Jumlah', 30e9]]);
    expect(rows.map((row) => row.revenueTypeRaw)).toEqual(['PKB', 'BBNKB']);
  });
});

describe('headings of common recaps', () => {
  const expected = [['Kudus', '2026-01', 5e9, 10e9], ['Kudus', '2026-02', 6e9, 11e9]];
  it('may have three lines, a line of currencies and a line of column numbers', () => {
    expect(facts(read([
      ['No', 'Kab/Kota', 'Tahun 2026', 'Tahun 2026', 'Tahun 2026', 'Tahun 2026'],
      ['No', 'Kab/Kota', 'Januari', 'Januari', 'Februari', 'Februari'],
      ['No', 'Kab/Kota', 'Target', 'Realisasi', 'Target', 'Realisasi'],
      [1, 2, 3, 4, 5, 6],
      [1, 'Kudus', 10e9, 5e9, 11e9, 6e9],
    ]))).toEqual(expected);
    const rows = read([
      [JANUARY], ['No', 'Kab/Kota', 'Target', 'Realisasi', 'Capaian'], [null, null, '(Rp)', '(Rp)', '(%)'], ['1', '2', '3', '4', '5=4/3'], [1, 'Kudus', 10e9, 5e9, 50],
    ]);
    expect(facts(rows)).toEqual([['Kudus', '2026-01', 5e9, 10e9]]);
    expect(codes(rows)).toEqual([]);
  });

  it('are found in a CSV whose amounts contain the other separator', async () => {
    const rows = parseUploadSheets(await readUploadFile(Buffer.from('wilayah;periode;nominal\nKudus;2026-01;1,234,567,890\nJepara;2026-01;2,345,678,901\n')));
    expect(rows.map((row) => row.grossRaw)).toEqual([1_234_567_890, 2_345_678_901]);
  });
});

describe('letterheads and legal grounds', () => {
  it('do not change type, year or subject', () => {
    const rows = read([
      ['PEMERINTAH PROVINSI JAWA TENGAH'], ['BADAN PENGELOLA PAJAK DAN RETRIBUSI DAERAH'], ['BIDANG ANGGARAN DAN PERBENDAHARAAN'],
      ['Berdasarkan Perda No. 5 Tahun 2023 tentang Pajak Daerah dan Retribusi Daerah'], ['PENERIMAAN PKB THN ANGGARAN 2026'], ['Kab/Kota', 'Jan'], ['Kudus', 5e9],
    ]);
    expect(facts(rows)).toEqual([['Kudus', '2026-01', 5e9, null]]);
    expect(rows[0].typeHints!.flatMap(typesMentioned)).toEqual(['pkb']);
    expect(rows[0].typeHints!.join()).not.toMatch(/retribusi/i);
    expect(facts(read([['LAPORAN PENERIMAAN PAJAK DAERAH (APBD) TAHUN 2026'], ['Kab/Kota', 'Jan'], ['Kudus', 6e9]]))).toEqual([['Kudus', '2026-01', 6e9, null]]);
  });
});

describe('titles and remarks', () => {
  const table: Cells[] = [['Kab/Kota', 'Jan'], ['Kudus', 5e9]];
  it('are read apart from the agency in the same cell or line', () => {
    for (const title of [
      'BADAN PENGELOLA PENDAPATAN DAERAH\nTARGET PENERIMAAN PKB TAHUN 2026', 'BAPENDA PROV. JATENG - TARGET PKB TAHUN 2026', 'BADAN PENGELOLA PAJAK DAN RETRIBUSI DAERAH TARGET PKB TAHUN 2026',
      'TARGET PENERIMAAN PKB TAHUN 2026 (PERATURAN GUBERNUR NO. 10 TAHUN 2026)', 'TARGET PENERIMAAN PKB TAHUN 2026 SESUAI PERGUB NO. 10 TAHUN 2025 TENTANG REALISASI BBNKB',
    ]) {
      const [row] = read([[title], ...table]);
      expect([row.periodRaw, row.grossRaw, row.targetRaw, typesMentioned(row.typeHints![0])], title).toEqual(['2026-01', null, 5e9, ['pkb']]);
    }
    const [row] = read([['PEMERINTAH PROVINSI JAWA TENGAH\nBADAN PENGELOLA PAJAK DAN RETRIBUSI DAERAH\nREALISASI PENERIMAAN PKB TAHUN 2026'], ...table]);
    expect([row.grossRaw, row.typeHints![0]]).toEqual([5e9, 'REALISASI PENERIMAAN PKB TAHUN 2026']);
  });

  it('have to agree with the name of the sheet, or someone looks', () => {
    const plain: Cells[] = [['Kab/Kota', 'Realisasi'], ['Kudus', 5e9]];
    expect(codes(read([[JANUARY], ...plain], 'Februari 2026'))).toEqual(['period_from_title']);
    expect(codes(read([[JANUARY], ...plain], 'Jan'))).toEqual([]);
    expect(codes(read([[T], ...table], 'PKB 2025'))).toEqual(['period_from_title']);
    expect(codes(read([['REALISASI PKB TAHUN 2026'], ...table], 'BBNKB'))).toEqual(['type_from_title']);
    expect(codes(read([['REALISASI PKB TAHUN 2026'], ...table], 'PKB'))).toEqual([]);
    expect(read([['REALISASI PAJAK DAERAH TAHUN 2026 (TIDAK TERMASUK PKB)'], ...table])[0].typeHints!.flatMap(typesMentioned)).toEqual([]);
  });

  it('between two pages change nothing about the second', () => {
    for (const remark of ['Catatan: BBNKB dilaporkan terpisah', 'Catatan: data Februari 2025 menyusul', 'Halaman 2', '*) target BPHTB', T]) {
      const rows = readKnown([[T], ['No', 'Kab/Kota', 'Jan'], ['B. BBNKB'], [1, 'Kudus', 5e9], [], [remark], ['No', 'Kab/Kota', 'Jan'], [2, 'Jepara', 7e9], ['', 'JUMLAH', 12e9]]);
      expect(rows.map((row) => [row.regionRaw, row.periodRaw, row.revenueTypeRaw]), remark).toEqual([['Kudus', '2026-01', 'bbnkb'], ['Jepara', '2026-01', 'bbnkb']]);
      expect(codes(rows), remark).toEqual([]);
    }
    const wrong = (total: number) => codes(readKnown([[T], ['Kab/Kota', 'Jan'], ['Kudus', 5e9], [], ['Kab/Kota', 'Jan'], ['Jepara', 7e9], ['JUMLAH', total]]));
    expect([wrong(12e9), wrong(7e9), wrong(11e9)]).toEqual([[], [], ['total_mismatch']]);
  });

  it.each(['REALISASI PKB TAHUN 2026, RIBUAN RUPIAH', 'REALISASI PENERIMAAN PKB TAHUN 2026 - Rp. RIBU', 'LAPORAN PKB RIBUAN RUPIAH TAHUN 2026'])('"%s" gives the unit', (title) => {
    expect(read([[title], ['Kab/Kota', 'Jan'], ['Kudus', 5e6]])[0].grossRaw).toBe(5e9);
  });
});

describe('titles just above the headings', () => {
  const heading = ['No', 'Kab/Kota', 'Target', 'Realisasi', '%'];
  it('may stand side by side', () => {
    expect(facts(read([[null, null, 'Bulan Januari 2026', null, '(dalam ribuan rupiah)'], heading, [1, 'Kudus', 9e6, 5e6, 55]]))).toEqual([['Kudus', '2026-01', 5e9, 9e9]]);
    expect(facts(read([[null, null, 'Tahun 2026', null, null, '(dalam ribuan rupiah)'], ['No', 'Kab/Kota', 'Jan', 'Feb', 'Mar', 'Jumlah'], [1, 'Kudus', 5e6, 4e6, 6e6, 15e6]])).map((row) => row[2])).toEqual([5e9, 4e9, 6e9]);
    expect(facts(read([[null, null, 'Bulan :', 'Januari 2026'], heading, [1, 'Kudus', 9e9, 5e9, 55]]))).toEqual([['Kudus', '2026-01', 5e9, 9e9]]);
    expect(facts(read([[null, null, 'Tahun :', '2026'], [null, null, 'Satuan :', 'Ribuan Rupiah'], ['No', 'Kab/Kota', 'Jan', 'Feb'], [1, 'Kudus', 5e6, 4e6]])).map((row) => row[2])).toEqual([5e9, 4e9]);
    expect(read([['PERIODE 2026-01'], heading, [1, 'Kudus', 9e9, 5e9, 55]])[0].periodRaw).toBe('2026-01');
  });

  it.each([
    'Terbilang: sebelas miliar rupiah', 'Denda di atas lima juta rupiah dilaporkan terpisah', 'Transaksi di atas Rp 1 miliar', 'Setoran tunai maksimal Rp 1 juta per hari',
    'Dibulatkan ke ribuan rupiah terdekat', 'Bukan dalam ribuan rupiah', 'Insentif satuan Rp 1.000 per lembar',
  ])('"%s" is no unit', (sentence) => {
    const table: Cells[] = [['Kab/Kota', 'Periode', 'Nominal'], ['Kudus', '2026-01', 5e9]];
    expect(read([[sentence], ...table])[0].grossRaw).toBe(5e9);
    expect(read([...table, [sentence]])[0].grossRaw).toBe(5e9);
  });

  it('give units in full, which a column may override', () => {
    expect(read([['(dalam Rp. 1.000.000,00)'], ['Kab/Kota', 'Periode', 'Nominal'], ['Kudus', '2026-01', 5]])[0].grossRaw).toBe(5e6);
    expect(facts(read([['Angka disajikan dalam rupiah'], ['Kab/Kota', 'Periode', 'Target (Rp juta)', 'Realisasi'], ['Kudus', '2026-01', 9, 5e6]]))).toEqual([['Kudus', '2026-01', 5e6, 9e6]]);
  });
});

describe('rows of known regions', () => {
  it('are kept, whatever stands in place of the amount', () => {
    const rows = readKnown([[T], ['Kab/Kota', 'Jan'], ['Kudus', 5e9], ['Jepara', '± 1,5 M'], ['Demak', 'sekitar 5 M'], ['Pati', 'data menyusul'], ['Blora', 'NIHIL *)'], ['Malang', 'lihat catatan'], ['Keterangan: *) sementara']]);
    expect(rows.map((row) => [row.regionRaw, row.grossRaw])).toEqual([['Kudus', 5e9], ['Jepara', '± 1,5 M'], ['Demak', 'sekitar 5 M'], ['Pati', 'data menyusul'], ['Blora', 'NIHIL *)'], ['Malang', 'lihat catatan']]);
  });

  it('that did not report cause no warning, also with a sum of 0', () => {
    expect(codes(readKnown([[T], ['Kab/Kota', 'Jan', 'Feb', 'Jumlah'], ['Kudus', 5e9, 4e9, 9e9], ['Jepara', null, null, 0]]))).toEqual([]);
  });
});

describe('sections', () => {
  const header = ['No', 'Kab/Kota', 'Jan'];
  const typesOf = (rows: readonly Cells[]) => readKnown([[T], ...rows]).map((row) => [row.regionRaw, row.revenueTypeRaw, row.provinceRaw]);

  it('go on after the headings are repeated on the next page', () => {
    expect(typesOf([header, ['A. PKB'], [1, 'Kudus', 5e9], ['B. BBNKB'], [1, 'Kudus', 6e9], [], header, [2, 'Jepara', 7e9]])).toEqual([['Kudus', 'pkb', ''], ['Kudus', 'bbnkb', ''], ['Jepara', 'bbnkb', '']]);
  });

  it('end where another levy begins, but not at groups of regions', () => {
    expect(typesOf([header, ['PKB'], [1, 'Kudus', 5e9], ['SWDKLLJ'], [1, 'Kudus', 6e9]])).toEqual([['Kudus', 'pkb', ''], ['Kudus', 'SWDKLLJ', '']]);
    expect(typesOf([header, ['A. PKB'], ['I. Eks Karesidenan Pati'], [1, 'Kudus', 5e9], ['II. Eks Karesidenan Semarang'], [1, 'Demak', 6e9]])).toEqual([['Kudus', 'pkb', ''], ['Demak', 'pkb', '']]);
  });

  it('may carry their total, which is checked', () => {
    const table = (total: number): Cells[] => [[T], header, ['A', 'PKB', total], [1, 'Kudus', 5e9], [2, 'Jepara', 6e9], ['B', 'BBNKB', 7e9], [1, 'Kudus', 7e9], ['', 'Jumlah', 18e9]];
    const rows = readKnown(table(11e9));
    expect(rows.map((row) => [row.regionRaw, row.revenueTypeRaw])).toEqual([['Kudus', 'pkb'], ['Jepara', 'pkb'], ['Kudus', 'bbnkb']]);
    expect(codes(rows)).toEqual([]);
    expect(codes(readKnown(table(12e9)))).toEqual(['total_mismatch']);
  });

  it('may be provinces with their total', () => {
    const rows = readKnown([[T], header, ['I', 'PROVINSI JAWA TENGAH', 11e9], [1, 'Kudus', 5e9], [2, 'Jepara', 6e9], ['II', 'Provinsi Jawa Timur', 9e9], [1, 'Kab. Malang', 4e9], [2, 'Kota Malang', 5e9], ['', 'JUMLAH', 20e9]]);
    expect(rows.map((row) => [row.provinceRaw, row.regionRaw, row.grossRaw])).toEqual([
      ['JAWA TENGAH', 'Kudus', 5e9], ['JAWA TENGAH', 'Jepara', 6e9], ['Jawa Timur', 'Kab. Malang', 4e9], ['Jawa Timur', 'Kota Malang', 5e9],
    ]);
    expect(codes(rows)).toEqual([]);
    // Provinces alone are no kabupaten/kota, and are refused row by row later.
    expect(readKnown([[T], header, [1, 'Provinsi Jawa Tengah', 11e9], [2, 'Provinsi Jawa Timur', 9e9]]).map((row) => row.regionRaw)).toEqual(['Provinsi Jawa Tengah', 'Provinsi Jawa Timur']);
  });
});

describe('types below each region', () => {
  it('are refused when the lines do not repeat the region', () => {
    const refused = /tidak menyebut wilayahnya/;
    expect(() => readKnown([[T], ['Kab/Kota', 'Jan'], ['Kudus', 8e9], ['PKB', 5e9], ['BBNKB', 3e9], ['Jepara', 9e9], ['PKB', 9e9]])).toThrow(refused);
    expect(() => readKnown([[T], ['Kab/Kota', 'Jan'], ['Kudus', null], ['PKB', 5e9], ['BBNKB', 3e9]])).toThrow(refused);
  });

  it('stay rows of their own in a table with a column for them', () => {
    const rows = readKnown([[JANUARY], ['Kab/Kota', 'Jenis', 'Realisasi'], ['Kudus', 'PKB', 5e9], [null, 'BBNKB', 3e9], ['Jepara', 'PKB', 6e9]]);
    // The row without a region is an error that the operator has to fix.
    expect(rows.map((row) => [row.regionRaw, row.revenueTypeRaw, row.grossRaw])).toEqual([['Kudus', 'PKB', 5e9], ['', 'BBNKB', 3e9], ['Jepara', 'PKB', 6e9]]);
  });
});

describe('total rows', () => {
  const check = (...tail: Cells[]) => codes(readKnown([[T], ['No', 'Kab/Kota', 'Jan'], [1, 'Kudus', 5e9], [2, 'Jepara', 6e9], ...tail]));
  it('are compared only when they add up the rows above', () => {
    expect(check(['', 'Jumlah', 11e9], ['', 'Rata-rata', 5.5e9])).toEqual([]);
    expect(check(['', 'Jumlah bulan ini', 11e9], ['', 'Jumlah s.d. Bulan Lalu', 90e9], ['', 'Jumlah s.d. Bulan Ini', 101e9])).toEqual([]);
    expect(check(['', 'Total wajib pajak', 85000])).toEqual([]);
    expect(check(['', 'Jumlah pindahan', 11e9], [3, 'Demak', 1e9], ['', 'Jumlah', 12e9])).toEqual([]);
    expect(check(['', 'Jumlah Kabupaten', 11e9], [3, 'Kota Malang', 1e9], ['', 'Jumlah Kota', 1e9], ['', 'Jumlah Seluruhnya', 12e9])).toEqual([]);
    expect(check(['', 'Jumlah Kabupaten', 12e9])).toEqual(['total_mismatch']);
    expect(codes(readKnown([[T], ['No', 'Kab/Kota', 'Jan'], ['', 'TOTAL', 11e9], [1, 'Kudus', 5e9], [2, 'Jepara', 6e9]]))).toEqual([]);
    expect(codes(readKnown([[T], ['No', 'Kab/Kota', 'Jan'], ['', 'TOTAL', 12e9], [1, 'Kudus', 5e9], [2, 'Jepara', 6e9]]))).toEqual(['total_mismatch']);
  });

  it('are compared for each region in a table by type', () => {
    const table = (total: number): Cells[] => [['Kab/Kota', 'Periode', 'Jenis', 'Realisasi'], ['Kudus', '2026-01', 'PKB', 5e9], ['Kudus', '2026-01', 'BBNKB', 5e9], ['Kudus', '2026-01', 'Jumlah', total], ['Jepara', '2026-01', 'PKB', 1e9], ['Jumlah PKB', null, null, 6e9]];
    expect(codes(readKnown(table(10e9)))).toEqual([]);
    expect(codes(readKnown(table(99e9)))).toEqual(['total_mismatch']);
  });
});

describe('figures that only look like something else', () => {
  it('are running totals under "s.d." as soon as they rise', () => {
    const under = (title: string, rows: Cells[]) => codes(readKnown([[title], ['Kab/Kota', 'Jan', 'Feb'], ...rows]));
    expect(under('REALISASI PKB S.D. BULAN FEBRUARI 2026', [['Kudus', 5e9, 11e9], ['Jepara', 4e9, 9e9]])).toEqual(['maybe_cumulative']);
    expect(under('REALISASI PKB S.D. BULAN FEBRUARI 2026', [['Kudus', 5e9, 6e9], ['Jepara', 4e9, 3e9]])).toEqual([]);
    expect(under('REALISASI PKB TAHUN 2026', [['Kudus', 5e9, 11e9], ['Jepara', 4e9, 9e9]])).toEqual([]);
  });

  it('are running totals when no region ever goes down', () => {
    const months = (rows: Cells[]) => codes(readKnown([[T], ['Kab/Kota', 'Jan', 'Feb', 'Mar'], ...rows]));
    const rising: Cells[] = [['Kudus', 5e9, 11e9, 18e9], ['Jepara', 1e9, 1e9, 4e9], ['Demak', 2e9, 5e9, 9e9], ['Pati', 3e9, 5e9, 8e9]];
    expect(months(rising)).toEqual(['maybe_cumulative']);
    expect(months([...rising, ['Blora', 3e9, 2e9, 4e9]])).toEqual([]);
  });

  it('are receipts under "Capaian (Rp)"', () => {
    expect(facts(read([[JANUARY], ['Kab/Kota', 'Target (Rp)', 'Capaian (Rp)', 'Capaian (%)'], ['Kudus', 9e9, 5e9, 55]]))).toEqual([['Kudus', '2026-01', 5e9, 9e9]]);
    expect(facts(read([[JANUARY], ['KABUPATEN/KOTA SE-JAWA TENGAH', 'Target (Rp)', 'Capaian Penerimaan (Rp)', 'Capaian (%)'], ['Kudus', 9e9, 5e9, 55]]))).toEqual([['Kudus', '2026-01', 5e9, 9e9]]);
  });

  it('are the target of a year beside a column for every month', () => {
    const rows = read([[T], ['Kab/Kota', 'Target', 'Jan', 'Feb', 'Rata-rata', 'Kenaikan/(Penurunan) Rp'], ['Kudus', 60e9, 5e9, 4e9, 4.5e9, 1e9]]);
    expect(facts(rows)).toEqual([['Kudus', '2026-01', 5e9, null], ['Kudus', '2026-02', 4e9, null]]);
    expect(codes(rows)).toEqual(['target_ignored']);
    for (const heading of ['Target Tahun 2026', 'APBD 2026', 'Anggaran', 'Pagu']) {
      const monthly = read([[JANUARY], ['Kab/Kota', heading, 'Realisasi Bulan Ini', '%'], ['Kudus', 60e9, 5e9, 8]]);
      expect([facts(monthly), codes(monthly)], heading).toEqual([[['Kudus', '2026-01', 5e9, null]], ['target_ignored']]);
    }
  });

  it('are sums in a group of their own beside groups of types', () => {
    const rows = read([[JANUARY.replace('PKB ', '')], ['Kab/Kota', 'Opsen PKB', null, 'Opsen BBNKB', null, 'Jumlah', null], [null, 'Target', 'Realisasi', 'Target', 'Realisasi', 'Target', 'Realisasi'], ['Kudus', 9e9, 5e9, 8e9, 4e9, 17e9, 9e9]]);
    expect(rows.map((row) => [row.revenueTypeRaw, row.grossRaw, row.targetRaw])).toEqual([['pkb', 5e9, 9e9], ['bbnkb', 4e9, 8e9]]);
    expect(() => read([[JANUARY.replace('PKB ', '')], ['Kab/Kota', 'PKB', 'Opsen PKB'], ['Kudus', 9e9, 5e9]])).toThrow(/uang yang berbeda/);
  });

  it('are a jotting when there is only one', () => {
    const [row] = readKnown([[T], ['Kab/Kota', 'Jan'], ['Kudus', 5e9, 5e9], ['Jepara', 6e9], ['Demak', 7e9]]);
    expect(row.notices).toMatchObject([{ code: 'column_ignored', message: expect.stringContaining('kolom C tanpa judul') }]);
  });
});

describe('separators', () => {
  it('are found below a title with commas in it', async () => {
    const rows = parseUploadSheets(await readUploadFile(Buffer.from('REALISASI PKB, BBNKB, DAN PBB-P2 TAHUN 2026;;;\nKab/Kota;Jan;Feb;Mar\nKudus;5000000000;4000000000;6000000000\n')));
    expect(rows.map((row) => row.grossRaw)).toEqual([5e9, 4e9, 6e9]);
  });
});
