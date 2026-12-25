import { parentPort } from 'node:worker_threads';

import { RegionDirectory } from '../services/region-directory';
import { UploadParseError, readUploadFile } from '../services/upload-file';
import { parseUploadSheets } from '../services/upload-layout';

import type { ReadAnswer, ReadRequest } from './upload-reader';

/** The other side of `upload-reader.ts`. Nothing here may need the settings, the database or the network. */

export async function read({ content, regions, aliases }: ReadRequest): Promise<ReadAnswer> {
  try {
    const sheets = await readUploadFile(Buffer.from(content.buffer, content.byteOffset, content.byteLength));
    const directory = new RegionDirectory(regions, aliases);
    return { rows: parseUploadSheets(sheets, (name) => directory.findByName(name).some((region) => region.level === 2)) };
  } catch (error) {
    if (error instanceof UploadParseError) return { unusable: error.message };
    return { failed: error instanceof Error ? error.stack ?? error.message : String(error) };
  }
}

parentPort?.on('message', (request: ReadRequest) => {
  void read(request).then((answer) => parentPort?.postMessage(answer));
});
