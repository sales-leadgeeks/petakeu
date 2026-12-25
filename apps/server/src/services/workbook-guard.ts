import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

import { UploadParseError } from './upload-file';

/**
 * An .xlsx file is a zip archive, and a few kilobytes of zip can unpack to
 * gigabytes. This unpacks it once with hard limits before anything reads it. The
 * sizes that the archive itself states are not believed. Whatever gets past it
 * meets the limits of the thread in `jobs/upload-reader.ts`.
 */

const inflate = promisify(inflateRaw);

const MAX_ENTRIES = 2_000;
const MAX_UNPACKED_BYTES = 150 * 1024 * 1024;
/** 514 regions, 12 months and 5 types with 20 columns are 0.62 million. The memory of `worker` in docker-compose.prod.yml is made for this. */
const MAX_CELLS = 650_000;
/**
 * Cells without a value need a fraction of that. Titles over all 16,384 columns are usual, a few on each sheet of a year:
 * 1.6 million. Beyond two million a list of them has to grow in one piece, and when that fails V8 ends the whole process
 * instead of the thread.
 */
const MAX_EMPTY_CELLS = 2_000_000;

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

const damaged = () => new UploadParseError('Berkas Excel rusak, sehingga tidak dapat dibaca.');
const tooLarge = () =>
  new UploadParseError('Isi berkas Excel terlalu besar untuk diproses. Pisahkan menjadi beberapa berkas, atau hapus lembar dan format yang tidak dipakai.');

function findEnd(buffer: Buffer): number {
  // The record is 22 bytes, followed by a comment of at most 65,535.
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 22 - 0xffff); index -= 1) {
    if (buffer.readUInt32LE(index) === END_OF_DIRECTORY) return index;
  }
  throw damaged();
}

const columnNumber = (letters: string) => [...letters.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);

/** `empty`: cells without anything in them, and those that merged areas cover. ExcelJS makes one for each of these, also where the file has none. */
function countCells(xml: Buffer): { filled: number; empty: number } {
  // Every character as one byte: the names and references that are looked for have no others.
  const text = xml.toString('latin1');
  let all = 0;
  let empty = 0;
  for (const cell = /<(?:\w{1,20}:)?c[\s/>]/g; cell.exec(text); ) all += 1;
  for (const cell = /<(?:\w{1,20}:)?c(?:\s[^<>]{0,300})?\/>/g; cell.exec(text); ) empty += 1;
  const filled = all - empty;
  for (const [, from, top, to, bottom] of text.matchAll(/<(?:\w{1,20}:)?mergeCell\s[^>]{0,200}?ref\s*=\s*["']\$?([A-Za-z]{1,3})\$?(\d{1,7}):\$?([A-Za-z]{1,3})\$?(\d{1,7})["']/g)) {
    empty += (Math.abs(columnNumber(to) - columnNumber(from)) + 1) * (Math.abs(Number(bottom) - Number(top)) + 1);
  }
  return { filled, empty };
}

export async function assertReasonableWorkbook(buffer: Buffer): Promise<void> {
  let unpacked = 0;
  const cells = { filled: 0, empty: 0 };
  try {
    const end = findEnd(buffer);
    const entries = buffer.readUInt16LE(end + 10);
    if (entries > MAX_ENTRIES) throw tooLarge();
    const start = buffer.readUInt32LE(end + 16);
    let position = start;
    for (let entry = 0; entry < entries; entry += 1) {
      if (buffer.readUInt32LE(position) !== DIRECTORY_ENTRY) throw damaged();
      const method = buffer.readUInt16LE(position + 10);
      const packedSize = buffer.readUInt32LE(position + 20);
      const nameLength = buffer.readUInt16LE(position + 28);
      const name = buffer.toString('utf8', position + 46, position + 46 + nameLength);
      const local = buffer.readUInt32LE(position + 42);
      position += 46 + nameLength + buffer.readUInt16LE(position + 30) + buffer.readUInt16LE(position + 32);

      if (buffer.readUInt32LE(local) !== LOCAL_ENTRY) throw damaged();
      const from = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const packed = buffer.subarray(from, from + packedSize);
      if (packed.length !== packedSize || (method !== STORED && method !== DEFLATED)) throw damaged();
      // zlib refuses a limit of 0; an empty rest is caught by the check below.
      const content = method === STORED ? packed : await inflate(packed, { maxOutputLength: Math.max(1, MAX_UNPACKED_BYTES - unpacked) });
      unpacked += content.length;
      if (unpacked > MAX_UNPACKED_BYTES) throw tooLarge();
      if (/worksheets\/[^/]+\.xml$/i.test(name)) {
        const sheet = countCells(content);
        cells.filled += sheet.filled;
        cells.empty += sheet.empty;
      }
      if (cells.filled > MAX_CELLS || cells.empty > MAX_EMPTY_CELLS) throw tooLarge();
    }
    // Where something stands between the list of parts and the end, or the list says that it is longer,
    // another program may find another list. ExcelJS does, and would read parts that were not looked at.
    if (position !== end || buffer.readUInt32LE(end + 12) !== end - start) throw damaged();
  } catch (error) {
    if (error instanceof UploadParseError) throw error;
    if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
    throw damaged();
  }
}
