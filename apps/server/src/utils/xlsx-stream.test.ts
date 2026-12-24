import { randomBytes } from "node:crypto";
import { setImmediate as nextMacrotask } from "node:timers/promises";
import { Writable } from "node:stream";

import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { waitForZipInput } from "./xlsx-stream";

function openSheet(output: Writable) {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: output });
  return { workbook, sheet: workbook.addWorksheet("Data") };
}

async function writeBatch(sheet: ExcelJS.Worksheet) {
  for (let i = 0; i < 200; i += 1) sheet.addRow([randomBytes(1024).toString("base64")]).commit();
  await nextMacrotask();
}

describe("waitForZipInput", () => {
  it("parks the writer while the consumer is stalled and resumes when it reads again", async () => {
    let release: (() => void) | undefined;
    const stalled = new Writable({
      highWaterMark: 1024,
      write(_chunk, _encoding, done) {
        if (release) done();
        else release = done;
      }
    });
    const { workbook, sheet } = openSheet(stalled);

    let batches = 0;
    const writing = (async () => {
      for (; batches < 40; batches += 1) {
        await writeBatch(sheet);
        await waitForZipInput(sheet, new Promise(() => undefined));
      }
      await workbook.commit();
    })();

    await new Promise((resolve) => setTimeout(resolve, 300));
    // 40 batches are ~11 MB; the zip's own stages may hold a few MB before parking.
    expect(batches).toBeLessThan(20);

    release?.();
    await writing;
    expect(batches).toBe(40);
  });

  it("returns when the abort promise settles even though the zip never drains", async () => {
    const { sheet } = openSheet(new Writable({ highWaterMark: 1, write: () => undefined }));
    for (let i = 0; i < 5; i += 1) await writeBatch(sheet);
    await expect(waitForZipInput(sheet, Promise.resolve("aborted"))).resolves.toBeUndefined();
  });
});
