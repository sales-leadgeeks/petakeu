import ExcelJS from 'exceljs';

import { getPgPool } from '../db/postgres';

import { listRevenueTypes } from './fiscal-rule-service';

export const TEMPLATE_FILENAME = 'template-setoran-petakeu.xlsx';

const COLUMNS: ReadonlyArray<{ header: string; width: number; required: string; description: string; example: string }> = [
  { header: 'kode_bps', width: 12, required: 'Ya, atau isi nama_wilayah', description: 'Kode BPS 4 angka. Kode Kemendagri boleh dipakai dengan titik, misalnya 33.19.', example: '3319' },
  { header: 'nama_wilayah', width: 36, required: 'Ya, atau isi kode_bps', description: 'Nama kabupaten/kota. Jika kode juga diisi, keduanya harus menunjuk wilayah yang sama.', example: 'Kabupaten Kudus' },
  { header: 'periode', width: 14, required: 'Ya', description: 'Bulan setoran.', example: '2026-01 atau Januari 2026' },
  { header: 'jenis', width: 14, required: 'Tidak', description: 'Jenis penerimaan. Kosong berarti Setoran.', example: 'PKB' },
  { header: 'nominal', width: 22, required: 'Ya', description: 'Setoran bruto dalam rupiah. Isi 0 jika memang nihil. Kosongkan jika belum ada laporan: kosong tidak dihitung sebagai nol.', example: '1.500.000.000' },
  { header: 'bagi_hasil', width: 22, required: 'Tidak', description: 'Bagian provinsi. Dihitung otomatis jika kosong.', example: '225.000.000' },
  { header: 'netto', width: 22, required: 'Tidak', description: 'Bruto dikurangi bagian provinsi. Dihitung otomatis jika kosong.', example: '1.275.000.000' },
  { header: 'target', width: 22, required: 'Tidak', description: 'Target bruto wilayah untuk bulan dan jenis ini.', example: '2.000.000.000' },
  { header: 'sumber', width: 16, required: 'Ya', description: 'Asal data. Mengunggah lagi dengan wilayah, periode, jenis, dan sumber yang sama menggantikan data lama.', example: 'PAD' },
];

function styleHeader(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
}

/** An empty data sheet plus instructions and the region codes. No sample rows: they would be imported as real data. */
export async function buildUploadTemplate(): Promise<Buffer> {
  const pool = getPgPool();
  const types = await listRevenueTypes(pool);
  const { rows: regions } = await pool.query<{ code_bps: string; name: string; province: string }>(
    'SELECT r.code_bps, r.name, p.name AS province FROM regions r JOIN regions p ON p.id = r.parent_id WHERE r.level = 2 ORDER BY r.code_bps',
  );

  const workbook = new ExcelJS.Workbook();
  const data = workbook.addWorksheet('Data', { views: [{ state: 'frozen', ySplit: 1 }] });
  data.columns = COLUMNS.map((column) => ({ header: column.header, width: column.width }));
  styleHeader(data.getRow(1));
  // Text format keeps Excel from turning "2026-01" into a date or dropping zeros.
  for (const column of ['A', 'C']) data.getColumn(column).numFmt = '@';
  for (const column of ['E', 'F', 'G', 'H']) data.getColumn(column).numFmt = '#,##0.00';
  for (let row = 2; row <= 1000; row += 1) {
    data.getCell(`D${row}`).dataValidation = {
      type: 'list', allowBlank: true, formulae: [`"${types.map((type) => type.name).join(',')}"`],
      showErrorMessage: true, errorTitle: 'Jenis tidak dikenal', error: 'Pilih salah satu jenis penerimaan dari daftar.',
    };
  }

  const guide = workbook.addWorksheet('Petunjuk');
  guide.columns = [{ header: 'Kolom', width: 18 }, { header: 'Wajib', width: 26 }, { header: 'Penjelasan', width: 90 }, { header: 'Contoh', width: 28 }];
  styleHeader(guide.getRow(1));
  for (const column of COLUMNS) guide.addRow([column.header, column.required, column.description, column.example]);
  guide.addRow([]);
  guide.addRow(['Jenis', '', types.map((type) => type.name).join(', ')]);
  guide.addRow(['Alur', '', 'Isi sheet Data, simpan, lalu unggah. Data baru dipakai setelah Anda meninjau dan mengonfirmasinya, dan baru tampil untuk umum setelah dipublikasikan.']);
  guide.getColumn(3).alignment = { wrapText: true, vertical: 'top' };

  const codes = workbook.addWorksheet('Daftar Wilayah', { views: [{ state: 'frozen', ySplit: 1 }] });
  codes.columns = [{ header: 'kode_bps', width: 12 }, { header: 'nama_wilayah', width: 44 }, { header: 'provinsi', width: 32 }];
  styleHeader(codes.getRow(1));
  for (const region of regions) codes.addRow([region.code_bps, region.name, region.province]);

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
