import PDFDocument from 'pdfkit';

import { MAX_REPORT_LOGO_BYTES } from '../validators/report';

export interface Logo {
  bytes: Buffer;
  extension: 'png' | 'jpeg';
  width: number;
  height: number;
}

/** A logo that is really a bounded PNG or JPEG, checked again because jobs can outlive the validation that let them in. */
export function readLogo(dataUri: string): Logo | undefined {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUri);
  if (!match || match[2].length % 4 !== 0) return undefined;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_REPORT_LOGO_BYTES) return undefined;
  const magic = match[1] === 'png' ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) : Buffer.from([0xff, 0xd8, 0xff]);
  if (!bytes.subarray(0, magic.length).equals(magic)) return undefined;
  try {
    // A damaged picture must not stop the report.
    const { width, height } = (new PDFDocument({ autoFirstPage: false }) as unknown as { openImage(source: Buffer): { width: number; height: number } }).openImage(bytes);
    return width > 0 && height > 0 ? { bytes, extension: match[1] as Logo['extension'], width, height } : undefined;
  } catch {
    return undefined;
  }
}
