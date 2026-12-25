import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { UploadParseError } from '../services/upload-file';
import { logger } from '../utils/logger';

import type { RegionList } from '../services/region-directory';
import type { ParsedUploadRow } from '../services/upload-layout';

/**
 * Reads uploaded files in a thread of its own. Whatever is in a file, it can take
 * this much time and memory at most, and everything else that this process does
 * goes on meanwhile: mails, reports, alerts.
 */

export interface ReadRequest extends RegionList {
  content: Uint8Array;
}
/** `unusable`: the file is the problem, and the message is for whoever uploaded it. */
export type ReadAnswer = { rows: ParsedUploadRow[] } | { unusable: string } | { failed: string };

interface Limits {
  /** A file with the most figures allowed takes 6 seconds on two processors. */
  timeoutMs: number;
  /** Counts only while the process runs without --max-old-space-size, which V8 puts above it. */
  memoryMb: number;
}
const LIMITS: Limits = { timeoutMs: 120_000, memoryMb: 1000 };
/** Memory that a large file has used is given back by ending the thread. */
const KEEP_AFTER_BYTES = 1024 * 1024;
export const TOO_HARD = 'Berkas ini terlalu berat untuk dibaca. Salin hanya tabel datanya ke buku kerja baru, lalu unggah yang itu.';

let idle: Worker | null = null;

function startThread(memoryMb: number): Worker {
  const extension = path.extname(__filename);
  const thread = new Worker(path.join(__dirname, `upload-reader-thread${extension}`), {
    // During development and tests the source itself runs.
    execArgv: extension === '.ts' ? ['--require', 'ts-node/register/transpile-only'] : [],
    resourceLimits: { maxOldGenerationSizeMb: memoryMb },
  });
  // One that ends while it waits is nobody's failure.
  thread.on('error', () => undefined).on('exit', () => { if (idle === thread) idle = null; });
  return thread;
}

export async function readUpload(request: ReadRequest, limits: Partial<Limits> = {}): Promise<ParsedUploadRow[]> {
  const { timeoutMs, memoryMb } = { ...LIMITS, ...limits };
  // One waits for the next file: loading the code takes longer than reading most files.
  const thread = (limits.memoryMb === undefined ? idle : null) ?? startThread(memoryMb);
  idle = null;
  thread.ref();
  let timer: NodeJS.Timeout | undefined;
  let settle: (answer: ReadAnswer) => void = () => undefined;
  const onError = (error: Error & { code?: string }) => settle(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? { unusable: TOO_HARD } : { failed: error.stack ?? error.message });
  const onExit = (code: number) => settle({ failed: `The thread that reads files ended with ${code}` });
  let reusable = false;
  try {
    const answer = await new Promise<ReadAnswer>((resolve) => {
      settle = resolve;
      thread.on('message', resolve).on('error', onError).on('exit', onExit);
      timer = setTimeout(() => resolve({ unusable: TOO_HARD }), timeoutMs);
      thread.postMessage(request);
    });
    thread.off('message', settle);
    if ('unusable' in answer) {
      if (answer.unusable === TOO_HARD) logger.warn({ bytes: request.content.length }, '[upload-reader] A file needed too much time or memory');
      else reusable = true;
      throw new UploadParseError(answer.unusable);
    }
    if ('failed' in answer) throw new Error(answer.failed);
    reusable = true;
    return answer.rows;
  } finally {
    clearTimeout(timer);
    if (reusable && !idle && limits.memoryMb === undefined && request.content.length <= KEEP_AFTER_BYTES) {
      thread.off('error', onError).off('exit', onExit);
      idle = thread;
      thread.unref();
    } else {
      // A regular expression that does not end can only be stopped with its thread.
      void thread.terminate();
    }
  }
}
