import { crc32, inflateSync } from 'node:zlib';

import PDFDocument from 'pdfkit';

export const MAX_REPORT_LOGO_BYTES = 128 * 1024;
/** A few bytes can declare a picture that takes gigabytes to unpack. */
const MAX_SIDE = 2_000;

export interface Logo {
  bytes: Buffer;
  extension: 'png' | 'jpeg';
  width: number;
  height: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Samples per pixel and allowed bit depths, by colour type. */
const PNG_COLOURS: Record<number, { samples: number; depths: number[] } | undefined> = {
  0: { samples: 1, depths: [1, 2, 4, 8, 16] }, 2: { samples: 3, depths: [8, 16] }, 3: { samples: 1, depths: [1, 2, 4, 8] }, 4: { samples: 2, depths: [8, 16] }, 6: { samples: 4, depths: [8, 16] },
};
/** x, y, step x, step y of the seven parts of an interlaced picture. */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;

/**
 * Checks a PNG down to its last line and drops what a logo does not need.
 * pdfkit unpacks some pictures later, where nobody can catch an error, and
 * trusts every length in the file; so nothing damaged may reach it.
 */
function checkedPng(bytes: Buffer): Omit<Logo, 'extension'> | undefined {
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return undefined;
  const kept: Buffer[] = [PNG_SIGNATURE];
  const pixels: Buffer[] = [];
  let header: Buffer | undefined;
  let palette = 0;
  for (let at = PNG_SIGNATURE.length, ended = false; !ended; ) {
    if (at + 12 > bytes.length) return undefined;
    const length = bytes.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > bytes.length) return undefined;
    const name = bytes.toString('latin1', at + 4, at + 8);
    const data = bytes.subarray(at + 8, end - 4);
    if (crc32(bytes.subarray(at + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return undefined;
    if ((name === 'IHDR') !== (at === PNG_SIGNATURE.length)) return undefined;
    if (name === 'IHDR') header = data;
    if (name === 'PLTE') palette = length / 3;
    if (name === 'IDAT') pixels.push(data);
    if (name === 'tRNS' && length > 256) return undefined;
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(name)) kept.push(bytes.subarray(at, end));
    ended = name === 'IEND';
    at = end;
  }
  if (!header || header.length !== 13) return undefined;
  const [width, height, depth, colour, interlaced] = [header.readUInt32BE(0), header.readUInt32BE(4), header[8], header[9], header[12]];
  const kind = PNG_COLOURS[colour];
  if (!kind?.depths.includes(depth) || interlaced > 1 || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) return undefined;
  if (palette > 256 || !Number.isInteger(palette) || (colour === 3) !== (palette > 0) && colour !== 2 && colour !== 6) return undefined;

  const parts = interlaced ? ADAM7 : [[0, 0, 1, 1] as const];
  const lines = parts.flatMap(([x, y, stepX, stepY]) => {
    const across = Math.ceil((width - x) / stepX);
    return across > 0 ? Array.from({ length: Math.max(0, Math.ceil((height - y) / stepY)) }, () => 1 + Math.ceil((across * depth * kind.samples) / 8)) : [];
  });
  const size = lines.reduce((sum, line) => sum + line, 0);
  const raw = inflateSync(Buffer.concat(pixels), { maxOutputLength: size });
  if (raw.length !== size) return undefined;
  // Each line begins with one of five filters; pdfkit throws on any other.
  for (let line = 0, at = 0; line < lines.length; at += lines[line], line += 1) if (raw[at] > 4) return undefined;
  return { bytes: Buffer.concat(kept), width, height };
}

function checkedJpeg(bytes: Buffer): Omit<Logo, 'extension'> | undefined {
  if (!bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return undefined;
  // Reads the header only; the picture goes into the file as it is.
  const { width, height } = (new PDFDocument({ autoFirstPage: false }) as unknown as { openImage(source: Buffer): { width: number; height: number } }).openImage(bytes);
  return width >= 1 && height >= 1 && width <= MAX_SIDE && height <= MAX_SIDE ? { bytes, width, height } : undefined;
}

/** The picture of a data URI, or nothing when it is not a sound PNG or JPEG of a bounded size. */
export function readLogo(dataUri: string): Logo | undefined {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUri);
  if (!match || match[2].length % 4 !== 0) return undefined;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_REPORT_LOGO_BYTES) return undefined;
  const extension = match[1] as Logo['extension'];
  try {
    const picture = extension === 'png' ? checkedPng(bytes) : checkedJpeg(bytes);
    return picture && { ...picture, extension };
  } catch {
    return undefined;
  }
}
