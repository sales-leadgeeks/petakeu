import { once } from 'node:events';

import type { Worksheet } from 'exceljs';
import type { Writable } from 'node:stream';

/** The zip library bundles readable-stream 2.x, which predates `writableNeedDrain`. */
interface LegacyWritable extends Writable {
  _writableState?: { needDrain?: boolean };
}

/**
 * ExcelJS's streaming writer pushes rows into the zip entry and ignores the
 * `false` that `write()` returns, so a slow consumer (or a busy CPU that delays
 * compression) lets the whole workbook pile up in memory. The entry's input
 * streams are only reachable through the writer's internal `StreamBuf.pipes`;
 * exceljs is pinned to 4.4.x, which is its final release line.
 */
function zipInputs(worksheet: Worksheet): LegacyWritable[] {
  const { stream } = worksheet as unknown as { stream?: { pipes?: LegacyWritable[] } };
  return stream?.pipes ?? [];
}

function needsDrain(input: LegacyWritable): boolean {
  return input.writableNeedDrain ?? input._writableState?.needDrain ?? false;
}

/** Resolves once the zip has caught up with the rows committed so far, or `abort` settles. */
export async function waitForZipInput(worksheet: Worksheet, abort: Promise<unknown>): Promise<void> {
  const pending = zipInputs(worksheet).filter(needsDrain);
  if (pending.length === 0) return;
  await Promise.race([
    Promise.all(pending.map((input) => once(input, 'drain'))).catch(() => undefined),
    abort,
  ]);
}
