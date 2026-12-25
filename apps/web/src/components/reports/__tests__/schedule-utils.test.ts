import { describe, expect, it } from "vitest";

import { describeTime, parseRecipients, recipientProblem } from "../schedule-utils";

describe("describeTime", () => {
  it.each([
    [{ cadence: "weekly", day: 7, time: "18:00", timezone: "Asia/Jayapura" }, "Setiap Minggu pukul 18.00 WIT"],
    [{ cadence: "monthly", day: 5, time: "07:30", timezone: "Asia/Jakarta" }, "Setiap bulan tanggal 5 pukul 07.30 WIB"],
    [{ cadence: "monthly", day: 31, time: "07:30", timezone: "Asia/Makassar" }, "Setiap bulan tanggal 31, atau hari terakhir bila lebih pendek, pukul 07.30 WITA"]
  ] as const)("%o", (schedule, text) => expect(describeTime(schedule)).toBe(text));
});

describe("recipients", () => {
  it("are read however people separate them, each once", () => {
    expect(parseRecipients(" A@kudus.go.id, b@kudus.go.id;\n\na@KUDUS.go.id  c@kudus.go.id")).toEqual(["a@kudus.go.id", "b@kudus.go.id", "c@kudus.go.id"]);
    expect(parseRecipients(" \n ")).toEqual([]);
  });

  it("are checked before they are sent", () => {
    expect(recipientProblem([])).toMatch(/paling sedikit satu/);
    expect(recipientProblem(["a@kudus.go.id", "bukan-surel"])).toBe('"bukan-surel" bukan alamat surel.');
    expect(recipientProblem(Array.from({ length: 21 }, (_, n) => `a${n}@kudus.go.id`))).toMatch(/Paling banyak 20/);
    expect(recipientProblem(["a@kudus.go.id"])).toBeNull();
  });
});
