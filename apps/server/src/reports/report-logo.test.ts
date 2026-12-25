import { PassThrough } from 'node:stream';
import { crc32, deflateSync } from 'node:zlib';

import PDFDocument from 'pdfkit';
import { describe, expect, it } from 'vitest';

import { MAX_REPORT_LOGO_BYTES, readLogo } from './report-logo';

const chunk = (name: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
};
interface Picture { width?: number; height?: number; depth?: number; colour?: number; interlaced?: number; pixels?: Buffer; extra?: Buffer[] }
const png = ({ width = 2, height = 2, depth = 8, colour = 6, interlaced = 0, pixels = deflateSync(Buffer.alloc(height * (1 + width * 4))), extra = [] }: Picture = {}) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, colour, 0, 0, interlaced], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), ...extra, chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
};
const uri = (bytes: Buffer, type = 'png') => `data:image/${type};base64,${bytes.toString('base64')}`;

/** What the plain PDF does with it; rejects like the process would have crashed. */
const draw = (bytes: Buffer) =>
  new Promise<number>((resolve, reject) => {
    const doc = new PDFDocument();
    let size = 0;
    doc.pipe(new PassThrough()).on('data', (part: Buffer) => (size += part.length)).on('end', () => resolve(size)).on('error', reject);
    doc.image(bytes, 0, 0);
    doc.end();
  });

describe('readLogo', () => {
  it.each<[string, Picture]>([
    ['transparent colour', {}],
    ['plain colour', { colour: 2, pixels: deflateSync(Buffer.alloc(2 * 7)) }],
    ['grey in one bit', { colour: 0, depth: 1, width: 9, pixels: deflateSync(Buffer.alloc(2 * 3)) }],
    ['a palette with transparency', { colour: 3, pixels: deflateSync(Buffer.alloc(2 * 3)), extra: [chunk('PLTE', Buffer.alloc(6)), chunk('tRNS', Buffer.from([0]))] }],
    // Counted by hand, part by part.
    ['interlaced', { width: 5, height: 5, interlaced: 1, pixels: deflateSync(Buffer.alloc(1 + 4 + (1 + 4) + (1 + 8) + 2 * (1 + 4) + (1 + 12) + 3 * (1 + 8) + 2 * (1 + 20))) }],
  ])('reads %s and what it returns can be drawn', async (_name, picture) => {
    const logo = readLogo(uri(png(picture)));
    expect(logo).toMatchObject({ extension: 'png', width: picture.width ?? 2, height: picture.height ?? 2 });
    await expect(draw(logo!.bytes)).resolves.toBeGreaterThan(500);
  });

  it('drops what a logo does not need', () => {
    const note = chunk('tEXt', Buffer.from('Author\0Budi'));
    expect(readLogo(uri(png({ extra: [note] })))?.bytes.includes('Budi')).toBe(false);
  });

  it.each<[string, Buffer]>([
    ['damaged pixels', png({ pixels: Buffer.from('ini bukan gambar') })],
    ['too few pixels', png({ pixels: deflateSync(Buffer.alloc(9)) })],
    ['more pixels than it declares', png({ pixels: deflateSync(Buffer.alloc(50_000_000)) })],
    ['a filter that does not exist', png({ pixels: deflateSync(Buffer.alloc(18, 9)) })],
    ['a size that would fill the memory', png({ width: 20_000, height: 20_000 })],
    ['no size', png({ width: 0 })],
    ['a chunk longer than the file, which made pdfkit loop for ever', Buffer.from('89504e470d0a1a0afffffff44141414100000000', 'hex')],
    ['a wrong checksum', (() => { const bytes = png(); bytes[20] ^= 1; return bytes; })()],
    ['an indexed picture without a palette', png({ colour: 3, pixels: deflateSync(Buffer.alloc(6)) })],
    ['only a signature', png().subarray(0, 8)],
    ['a cut file', png().subarray(0, 60)],
    ['a file that is too large', Buffer.concat([png(), Buffer.alloc(MAX_REPORT_LOGO_BYTES)])],
  ])('refuses %s', (_name, bytes) => {
    expect(readLogo(uri(bytes))).toBeUndefined();
  });

  it('refuses a JPEG that is damaged, too large, or something else', () => {
    const jpeg = (width: number) => Buffer.from(`ffd8ffe000104a46494600010100000100010000ffc0000b08${'0010'}${width.toString(16).padStart(4, '0')}01011100ffd9`, 'hex');
    expect(readLogo(uri(jpeg(16), 'jpeg'))).toMatchObject({ extension: 'jpeg', width: 16, height: 16 });
    expect(readLogo(uri(jpeg(9_000), 'jpeg'))).toBeUndefined();
    expect(readLogo(uri(Buffer.from('ffd8ffe0', 'hex'), 'jpeg'))).toBeUndefined();
    expect(readLogo(uri(png(), 'jpeg'))).toBeUndefined();
    expect(readLogo('https://contoh.go.id/logo.png')).toBeUndefined();
  });
});
