import { deflateRawSync } from 'node:zlib';

import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { readUploadFile } from './upload-file';
import { assertReasonableWorkbook } from './workbook-guard';

/** A zip archive by hand, so that it can lie about its sizes. */
function zip(entries: Array<{ name: string; content: Buffer; statedSize?: number }>): Buffer {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, content, statedSize } of entries) {
    const packed = deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(statedSize ?? content.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(statedSize ?? content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), packed);
    directory.push(central, Buffer.from(name));
    offset += 30 + name.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...directory, end]);
}

const MB = 1024 * 1024;

describe('workbooks that are larger than they look', { timeout: 30_000 }, () => {
  it('are refused by what they unpack to, whatever they claim', async () => {
    const bomb = zip([{ name: 'xl/worksheets/sheet1.xml', content: Buffer.alloc(160 * MB), statedSize: 100 }]);
    expect(bomb.length).toBeLessThan(MB);
    await expect(assertReasonableWorkbook(bomb)).rejects.toThrow(/terlalu besar/);
    // Spread over parts that are harmless one by one.
    const parts = Array.from({ length: 4 }, (_, index) => ({ name: `xl/media/${index}.bin`, content: Buffer.alloc(40 * MB) }));
    await expect(readUploadFile(zip(parts))).rejects.toThrow(/terlalu besar/);
    await expect(assertReasonableWorkbook(zip(parts.slice(0, 1)))).resolves.toBeUndefined();
  });

  it('are refused by their number of cells and parts', async () => {
    const cells = Buffer.from('<c r="A1"><v>1</v></c>'.repeat(650_001));
    await expect(assertReasonableWorkbook(zip([{ name: 'xl/worksheets/sheet1.xml', content: cells }]))).rejects.toThrow(/terlalu besar/);
    const many = Array.from({ length: 2_001 }, (_, index) => ({ name: `a${index}`, content: Buffer.from('x') }));
    await expect(assertReasonableWorkbook(zip(many))).rejects.toThrow(/terlalu besar/);
  });

  const sheet = (inner: string) => zip([{ name: 'xl/worksheets/sheet1.xml', content: Buffer.from(`<worksheet><sheetData>${inner}`) }]);
  it('are refused by areas and cells in any spelling', async () => {
    for (const cell of ['<c ', '<c\t', '<c>', '<x:c r="A1">']) await expect(assertReasonableWorkbook(sheet(cell.repeat(650_001)))).rejects.toThrow(/terlalu besar/);
    for (const cell of ['<c/>', '<x:c r="A1" />']) await expect(assertReasonableWorkbook(sheet(cell.repeat(2_500_001)))).rejects.toThrow(/terlalu besar/);
    await expect(assertReasonableWorkbook(sheet('</sheetData><mergeCells><mergeCell ref="A1:Z1048576"/></mergeCells>'))).rejects.toThrow(/terlalu besar/);
    await expect(assertReasonableWorkbook(sheet('<dimension ref="A1:XFD1048576"/><cols/><col/></sheetData><mergeCells><mergeCell ref="A1:XFD1"/></mergeCells><autoFilter ref="A1:XFD1048576"/>'))).resolves.toBeUndefined();
  });

  it('are refused when another program could find other parts in them', async () => {
    const [shown, hidden] = [sheet('<c r="A1"/>'), sheet('<c r="A1"><v>4242</v></c>')];
    const end = shown.length - 22;
    // Something between the list of parts and the end: ExcelJS moves every address by its length.
    await expect(assertReasonableWorkbook(Buffer.concat([shown.subarray(0, end), hidden.subarray(0, hidden.length - 22), shown.subarray(end)]))).rejects.toThrow(/rusak/);
    // A list with more entries than it admits.
    const two = zip([{ name: 'a.xml', content: Buffer.from('a') }, { name: 'xl/worksheets/sheet1.xml', content: Buffer.from('b') }]);
    two.writeUInt16LE(1, two.length - 12);
    await expect(assertReasonableWorkbook(two)).rejects.toThrow(/rusak/);
  });

  it('are refused when the archive does not hold together', async () => {
    const good = zip([{ name: 'a.xml', content: Buffer.from('halo') }]);
    for (const broken of [good.subarray(0, good.length - 5), good.subarray(4), Buffer.alloc(40)]) {
      await expect(assertReasonableWorkbook(broken)).rejects.toThrow(/rusak/);
    }
  });
});

describe('workbooks of ordinary people', () => {
  const read = async (build: (sheet: ExcelJS.Worksheet) => void) => {
    const book = new ExcelJS.Workbook();
    build(book.addWorksheet('Data'));
    return readUploadFile(Buffer.from(await book.xlsx.writeBuffer()));
  };

  it('may be formatted far beyond their data', async () => {
    const [sheet] = await read((data) => {
      data.addRows([['Kudus', 1], [], ['Jepara', 2]]);
      data.getCell('XFD1').font = { bold: true };
      data.getCell('A1048576').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } };
    });
    expect(sheet.rows).toEqual([['Kudus', 1], [], ['Jepara', 2]]);
  });

  it('may have a title over the full width of the sheet', async () => {
    const [sheet] = await read((data) => {
      data.getCell('A1').value = 'REALISASI PKB';
      data.mergeCells('A1:XFD1');
      data.getCell('A2').value = 'Kudus';
    });
    expect([sheet.rows[0][0], sheet.rows[0].length, sheet.rows[1]]).toEqual(['REALISASI PKB', 400, ['Kudus']]);
  });

  it('may have such titles on every sheet of a year, also with a cell for each column', async () => {
    const row = Array.from({ length: 16_384 }, () => '<c r="A1" s="0"/>').join('');
    const sheets = Array.from({ length: 12 }, (_, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      content: Buffer.from(`<worksheet><sheetData>${row.repeat(4)}<c r="A5"><v>1</v></c></sheetData><mergeCells>${'<mergeCell ref="A1:XFD1"/>'.repeat(4)}</mergeCells>`),
    }));
    await expect(assertReasonableWorkbook(zip(sheets))).resolves.toBeUndefined();
    // Cells with something in them are what costs memory.
    await expect(assertReasonableWorkbook(zip(sheets.map((sheet) => ({ ...sheet, content: Buffer.from(sheet.content.toString().replaceAll('s="0"/>', '><v>1</v></c>')) }))))).rejects.toThrow(/terlalu besar/);
  });

  it('may not hold data that far away', async () => {
    await expect(read((data) => { data.getCell('A100001').value = 1; })).rejects.toThrow(/di bawah baris 40\.000/);
    await expect(read((data) => { data.getCell(1, 401).value = 1; })).rejects.toThrow(/lebih dari 400 kolom/);
    await expect(readUploadFile(Buffer.from('a,b\n'.repeat(40_001)))).rejects.toThrow(/lebih dari 40\.000 baris/);
  });
});
