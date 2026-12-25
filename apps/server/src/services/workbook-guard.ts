import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

import { UploadParseError } from './upload-file';

/**
 * An .xlsx file is a zip archive, and a few kilobytes of zip can unpack to
 * gigabytes. This unpacks it once with hard limits before anything reads it. The
 * sizes that the archive itself states are not believed.
 */

const inflate = promisify(inflateRaw);

const MAX_ENTRIES = 2_000;
const MAX_UNPACKED_BYTES = 150 * 1024 * 1024;
/** 514 regions, 12 months and 5 types with 20 columns are 0.62 million. The memory of `worker` in docker-compose.prod.yml is made for this. */
const MAX_CELLS = 650_000;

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

function countCells(xml: Buffer): number {
  let count = 0;
  for (let index = xml.indexOf('<c '); index !== -1; index = xml.indexOf('<c ', index + 3)) count += 1;
  return count;
}

export async function assertReasonableWorkbook(buffer: Buffer): Promise<void> {
  let unpacked = 0;
  let cells = 0;
  try {
    const end = findEnd(buffer);
    const entries = buffer.readUInt16LE(end + 10);
    if (entries > MAX_ENTRIES) throw tooLarge();
    let position = buffer.readUInt32LE(end + 16);
    for (let entry = 0; entry < entries; entry += 1) {
      if (buffer.readUInt32LE(position) !== DIRECTORY_ENTRY) throw damaged();
      const method = buffer.readUInt16LE(position + 10);
      const packedSize = buffer.readUInt32LE(position + 20);
      const nameLength = buffer.readUInt16LE(position + 28);
      const name = buffer.toString('utf8', position + 46, position + 46 + nameLength);
      const local = buffer.readUInt32LE(position + 42);
      position += 46 + nameLength + buffer.readUInt16LE(position + 30) + buffer.readUInt16LE(position + 32);

      if (buffer.readUInt32LE(local) !== LOCAL_ENTRY) throw damaged();
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const packed = buffer.subarray(start, start + packedSize);
      if (packed.length !== packedSize || (method !== STORED && method !== DEFLATED)) throw damaged();
      // zlib refuses a limit of 0; an empty rest is caught by the check below.
      const content = method === STORED ? packed : await inflate(packed, { maxOutputLength: Math.max(1, MAX_UNPACKED_BYTES - unpacked) });
      unpacked += content.length;
      if (unpacked > MAX_UNPACKED_BYTES) throw tooLarge();
      if (/worksheets\/[^/]+\.xml$/i.test(name)) cells += countCells(content);
      if (cells > MAX_CELLS) throw tooLarge();
    }
  } catch (error) {
    if (error instanceof UploadParseError) throw error;
    if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
    throw damaged();
  }
}
