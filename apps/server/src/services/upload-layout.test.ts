import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { AMBIGUOUS_AMOUNT, MERGED_AMOUNT, UNCALCULATED_FORMULA } from "./upload-amount";
import { ENCRYPTED_MESSAGE, LEGACY_XLS_MESSAGE, UNKNOWN_FILE_MESSAGE, detectUploadKind, parseCsv, readUploadFile, type CellValue, type UploadSheet } from "./upload-file";
import { normalizePeriod, parseUploadSheets } from "./upload-layout";

const parse = (rows: CellValue[][], name = "Sheet1") => parseUploadSheets([{ name, rows }]);
const amounts = (rows: CellValue[][], name?: string) =>
  parse(rows, name).map((row) => [row.provinceRaw, row.regionRaw || row.codeBpsRaw, normalizePeriod(row.periodRaw), row.grossRaw]);

describe("normalizePeriod", () => {
  it.each([
    ["2026-01", "2026-01"], ["2026-1", "2026-01"], ["2026/01", "2026-01"], ["202601", "2026-01"], ["01/2026", "2026-01"], ["1-2026", "2026-01"],
    ["2026-01-31", "2026-01"], ["31/01/2026", "2026-01"], ["Januari 2026", "2026-01"], ["JAN-26", "2026-01"], ["Agst 2026", "2026-08"],
    ["Nopember 2026", "2026-11"], [new Date(Date.UTC(2026, 0, 1)), "2026-01"], ["2026-01-01T00:00:00.000Z", "2026-01"],
    ["2026-13", null], [2026.1, null], ["2026", null], ["Triwulan I 2026", null], ["", null], [null, null], ["3026-01", null]
  ])("%s -> %s", (value, expected) => expect(normalizePeriod(value)).toBe(expected));
});

describe("one row per amount", () => {
  it("finds the table below titles and skips column numbers, totals, repeated headers and footnotes", () => {
    const header = ["No", "Kode BPS", "Nama Kabupaten/Kota", "Bulan", "Jumlah Setoran", "Sumber"];
    expect(
      amounts([
        ["LAPORAN SETORAN DANA BAGI HASIL", null, null, null, null, null],
        ["TAHUN ANGGARAN 2026", null, null, null, null, null],
        [],
        header,
        [1, 2, 3, 4, 5, 6],
        [1, "3319", "Kab. Kudus", "2026-01", 1000, "PAD"],
        header,
        [2, "3371", "Kota Magelang", "2026-01", 2000, "PAD"],
        ["Jumlah", null, null, null, 3000, null],
        [null, null, "SUB TOTAL", null, 3000, null],
        ["Catatan: angka sementara"]
      ])
    ).toEqual([
      ["", "Kab. Kudus", "2026-01", 1000],
      ["", "Kota Magelang", "2026-01", 2000]
    ]);
  });

  it("uses a province heading for the rows below it", () => {
    expect(
      amounts([
        ["Kabupaten/Kota", "Periode", "Nominal"],
        ["Prop. Jawa Tengah", null, null],
        ["Kudus", "2026-01", 1],
        // A merged heading repeats its text in every cell.
        ["Provinsi Sulawesi Utara", "Provinsi Sulawesi Utara", "Provinsi Sulawesi Utara"],
        ["Kota Manado", "2026-01", 2]
      ])
    ).toEqual([
      ["Jawa Tengah", "Kudus", "2026-01", 1],
      ["Sulawesi Utara", "Kota Manado", "2026-01", 2]
    ]);
  });

  it("keeps the row number shown in Excel", () => {
    expect(parse([["Judul"], [], ["Wilayah", "Periode", "Nominal"], [], ["Kudus", "2026-01", 1]])[0].rowNumber).toBe(5);
  });

  it("reads the old template, whose jenis_penerimaan column is the source", () => {
    const [row] = parse([["kode_bps", "nama_wilayah", "periode", "nominal", "jenis_penerimaan"], ["3319", "Kudus", "2026-01", 1, "PAD"]]);
    expect(row).toMatchObject({ sourceRaw: "PAD", revenueTypeRaw: "PAD" });
  });

  it("gives files without a source column one fixed source, so a second upload replaces the first", () => {
    expect(parse([["Wilayah", "Periode", "Nominal"], ["Kudus", "2026-01", 1]])[0].sourceRaw).toBe("Setoran");
  });
});

describe("one column per month", () => {
  it("takes the year from the title, skips months without a report and ignores the total column", () => {
    const rows = parse([
      ["REALISASI SETORAN TAHUN 2026"],
      ["No", "Kabupaten", "Jan", "Feb", "Mar", "Jumlah"],
      [1, "Kudus", 100, "-", null, 100],
      [2, "Jepara", 0, 200, "–", 200]
    ]);
    expect(rows.map((row) => [row.regionRaw, row.periodRaw, row.grossRaw, row.location])).toEqual([
      ["Kudus", "2026-01", 100, "Baris 3, kolom Jan"],
      ["Jepara", "2026-01", 0, "Baris 4, kolom Jan"],
      ["Jepara", "2026-02", 200, "Baris 4, kolom Feb"]
    ]);
    expect(new Set(rows.map((row) => row.rowNumber)).size).toBe(3);
  });

  it("accepts the year in the column headings, as text or as dates", () => {
    expect(amounts([["Kabupaten", "Des 2025", "Jan 2026"], ["Kudus", 1, 2]]).map((row) => row[2])).toEqual(["2025-12", "2026-01"]);
    expect(amounts([["Kabupaten", new Date(Date.UTC(2026, 1, 1))], ["Kudus", 1]]).map((row) => row[2])).toEqual(["2026-02"]);
  });

  it("refuses to guess the year", () => {
    expect(() => parse([["Kabupaten", "Jan", "Feb"], ["Kudus", 1, 2]])).toThrow(/Tahun untuk kolom bulan "Jan" tidak pasti/);
    expect(() => parse([["Perbandingan 2025 dan 2026"], ["Kabupaten", "Jan"], ["Kudus", 1]])).toThrow(/Tahun/);
  });

  it("refuses months that cross into another year without saying so", () => {
    expect(() => parse([["TAHUN ANGGARAN 2025/26"], ["Kabupaten", "Okt", "Nov", "Des", "Jan"], ["Kudus", 1, 2, 3, 4]])).toThrow(/tidak pasti/);
    expect(() => parse([["TAHUN 2025"], ["Kabupaten", "Des", "Jan"], ["Kudus", 1, 2]])).toThrow(/tidak pasti/);
  });

  it("does not mistake the year of a regulation or a print date for the year of the data", () => {
    const table: CellValue[][] = [["Kabupaten", "Jan"], ["Kudus", 1]];
    expect(() => parse([["Berdasarkan UU No. 1 Tahun 2022"], ...table])).toThrow(/tidak pasti/);
    expect(parse([["Sesuai Perda Nomor 5 Tahun 2023"], ["Realisasi Tahun 2026"], ["Dicetak 3 Februari 2027"], ...table])[0].periodRaw).toBe("2026-01");
  });

  it("refuses two columns for the same month and the same kind of amount", () => {
    expect(() => parse([["Kabupaten", "Januari 2026", "Januari 2026"], ["Kudus", 100, 90]])).toThrow(/lebih dari satu kolom/);
    expect(() => parse([["Kabupaten", "Januari 2026", "Januari 2026"], [null, "Realisasi", "Realisasi"], ["Kudus", 100, 90]])).toThrow(/lebih dari satu kolom/);
  });
});

describe("one column per revenue type", () => {
  it("becomes one row per type", () => {
    const rows = parse([["Kabupaten", "Periode", "PKB", "BBNKB", "PBB-P2"], ["Kudus", "2026-01", 10, null, 30]]);
    expect(rows.map((row) => [row.revenueTypeRaw, row.grossRaw, row.location])).toEqual([["pkb", 10, "Baris 2, kolom PKB"], ["pbb_p2", 30, "Baris 2, kolom PBB-P2"]]);
  });

  it("is refused next to an amount column, whose relation to the types is unknown", () => {
    expect(() => parse([["Kabupaten", "Periode", "Setoran", "PKB"], ["Kudus", "2026-01", 100, 10]])).toThrow(/tidak jelas/);
  });
});

describe("amounts that need care", () => {
  const table = (header: string[], cells: CellValue[][]): CellValue[][] => [header, ...cells];

  it.each<[string, CellValue[][], number]>([
    ["a title", [["(dalam jutaan rupiah)"], ...table(["Wilayah", "Periode", "Nominal"], [["Kudus", "2026-01", 1250.5]])], 1_250_500_000],
    ["a column heading", table(["Wilayah", "Periode", "Nominal (Rp ribu)"], [["Kudus", "2026-01", "1.250,5"]]), 1_250_500],
    ["a line below the heading", table(["Wilayah", "Periode", "Nominal"], [[null, null, "(Miliar Rp)"], ["Kudus", "2026-01", 1.5]]), 1_500_000_000]
  ])("are scaled when %s states the unit", (_place, rows, expected) => {
    const row = parse(rows).find((item) => item.regionRaw === "Kudus");
    expect(row).toMatchObject({ grossRaw: expected, notices: [expect.objectContaining({ code: "amount_scaled" })] });
  });

  it("are not scaled by the word alone, and never when two units disagree", () => {
    expect(parse([["Program Sejuta Rumah"], ["Wilayah", "Periode", "Nominal (Rp)"], ["Kudus", "2026-01", 5]])[0]).toMatchObject({ grossRaw: 5 });
    expect(() => parse([["dalam jutaan rupiah"], ["Wilayah", "Periode", "Nominal (ribu)"], ["Kudus", "2026-01", 5]])).toThrow(/Satuan/);
  });

  it("keeps rows whose words resemble a heading", () => {
    const rows = parse([["No", "Status", "Nama Daerah", "Periode", "Nominal"], [1, "Kota", "Magelang", "Januari 2026", 5], [2, "Kabupaten", "Magelang", "Januari 2026", 6]]);
    expect(rows.map((row) => row.grossRaw)).toEqual([5, 6]);
  });

  it("flags text lines that a decimal comma split into too many values", () => {
    const [good, bad] = parseUploadSheets([{ name: "CSV", delimiter: ",", rows: [["wilayah", "periode", "nominal"], ["Kudus", "2026-01", "1500000"], ["Jepara", "2026-01", "1", "500", "000"]] }]);
    expect(good.problem).toBeUndefined();
    expect(bad.problem).toMatch(/lebih banyak isian/);
  });

  const readBook = async (rows: unknown[][], change?: (sheet: ExcelJS.Worksheet) => void) => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("2026");
    sheet.addRows(rows as never[]);
    change?.(sheet);
    return parseUploadSheets(await readUploadFile(Buffer.from(await book.xlsx.writeBuffer())));
  };

  it("reads formulas that add up to zero and does not multiply merged amounts", async () => {
    const rows = await readBook(
      [["Kabupaten", "Jan", "Feb", "Mar"], ["Kudus", { formula: "0+0", result: 0 }, 6, 7], ["Jepara", 900, null, null]],
      (sheet) => sheet.mergeCells("B3:D3")
    );
    expect(rows.filter((row) => row.regionRaw === "Kudus").map((row) => row.grossRaw)).toEqual([0, 6, 7]);
    expect(rows.filter((row) => row.regionRaw === "Jepara").map((row) => row.grossRaw)).toEqual([MERGED_AMOUNT, MERGED_AMOUNT, MERGED_AMOUNT]);
  });

  it("tells formulas that show nothing from formulas nobody calculated", async () => {
    const empty = { formula: 'IF(A1="","",1)' };
    // Excel saved results in this file, so the ones without a result show an empty text.
    const calculated = await readBook([["Wilayah", "Periode", "Nominal"], ["Kudus", "2026-01", { formula: "1+1", result: 2 }], ["Jepara", "2026-01", empty], [empty, empty, empty]]);
    expect(calculated.map((row) => [row.regionRaw, row.grossRaw])).toEqual([["Kudus", 2], ["Jepara", null]]);
    const untouched = await readBook([["Wilayah", "Periode", "Nominal"], ["Kudus", "2026-01", { formula: "1+1" }]]);
    expect(untouched[0].grossRaw).toBe(UNCALCULATED_FORMULA);
  });
});

describe("headings on two lines", () => {
  const read = (rows: CellValue[][]) => parse(rows).map((row) => [row.regionRaw, normalizePeriod(row.periodRaw), row.revenueTypeRaw, row.targetRaw, row.grossRaw]);

  it("keeps target and realisation of a month apart, with merged cells or without", () => {
    const expected = [["Kudus", "2026-02", "", 100, 90], ["Kudus", "2026-03", "", 110, 95], ["Jepara", "2026-02", "", 50, null]];
    const data: CellValue[][] = [["Kudus", 100, 90, 110, 95], ["Jepara", 50, null, null, "-"]];
    // As a CSV export writes merged cells, and as Excel shows them.
    expect(read([["TAHUN 2026"], ["Kab/Kota", "Februari", null, "Maret", null], [null, "Target", "Realisasi", "Target", "Realisasi"], ...data])).toEqual(expected);
    expect(read([["TAHUN 2026"], ["Kab/Kota", "Februari", "Februari", "Maret", "Maret"], ["Kab/Kota", "Target", "Realisasi", "Target", "Realisasi"], ...data])).toEqual(expected);
  });

  it("reads months under a heading that says what they are", () => {
    expect(read([["TAHUN 2026"], ["Kab/Kota", "Target", null, "Realisasi", null], [null, "Jan", "Feb", "Jan", "Feb"], ["Kudus", 1, 2, 3, 4]])).toEqual([
      ["Kudus", "2026-01", "", 1, 3], ["Kudus", "2026-02", "", 2, 4]
    ]);
    expect(read([["No", "Kab/Kota", "Realisasi 2025", null, "Realisasi 2026", null], [null, null, "Nov", "Des", "Nov", "Des"], [1, "Kudus", 1, 2, 3, 4]])).toEqual([
      ["Kudus", "2025-11", "", null, 1], ["Kudus", "2025-12", "", null, 2], ["Kudus", "2026-11", "", null, 3], ["Kudus", "2026-12", "", null, 4]
    ]);
    expect(read([[null, "PKB", null, "BBN-KB", null], ["Kab/Kota", "Jan 2026", "Feb 2026", "Jan 2026", "Feb 2026"], ["Kudus", 1, 2, 3, 4]])).toEqual([
      ["Kudus", "2026-01", "pkb", null, 1], ["Kudus", "2026-02", "pkb", null, 2], ["Kudus", "2026-01", "bbnkb", null, 3], ["Kudus", "2026-02", "bbnkb", null, 4]
    ]);
  });

  it("refuses figures below a heading that does not say what they are", () => {
    expect(() => parse([["TAHUN 2026"], ["Kab/Kota", "Februari", null], ["Kudus", 100, 90]])).toThrow(/tidak berjudul/);
  });
});

describe("what surrounds the figures", () => {
  const month = (rows: CellValue[][]) => parse(rows).map((row) => row.periodRaw);
  const table: CellValue[][] = [["Kab/Kota", "Jan"], ["Kudus", 1]];

  it("prefers a year column over the title, and combines it with a month column", () => {
    expect(month([["LAPORAN 2026"], ["Kab/Kota", "Tahun", "Jan"], ["Kudus", 2025, 1], ["Kudus", 2026, 2]])).toEqual(["2025-01", "2026-01"]);
    expect(month([["Kab/Kota", "Tahun", "Bulan", "Nominal"], ["Kudus", 2026, "Februari", 1], ["Kudus", 2026, 3, 1]])).toEqual(["2026-02", "2026-03"]);
    expect(month([["REALISASI TAHUN 2026"], ["Kab/Kota", "Bulan", "Nominal"], ["Kudus", "Februari", 1]])).toEqual(["2026-02"]);
  });

  it("does not take the year from a regulation, but does from a stated budget year next to one", () => {
    expect(() => parse([["Sesuai UU No. 1/2022"], ...table])).toThrow(/tidak pasti/);
    expect(month([["TA 2026"], ["Pergub 12/2024"], ...table])).toEqual(["2026-01"]);
    expect(month([["REALISASI TAHUN 2026 PER 2026-12-31"], ...table])).toEqual(["2026-01"]);
    expect(month([["Tahun 2026"], ["Dibandingkan dengan 2025"], ...table])).toEqual(["2026-01"]);
  });

  it("reads stacked tables with the title directly above each of them", () => {
    const rows = parse([["PKB TAHUN 2025"], ...table, ["Jumlah", 1], [], ["BBNKB TAHUN 2026"], ...table, ["Catatan: sementara"], ["Kab/Kota", "Jan"], ["Jepara", 3]]);
    expect(rows.map((row) => [row.regionRaw, row.periodRaw, row.typeHints?.[0]])).toEqual([
      ["Kudus", "2025-01", "PKB TAHUN 2025"], ["Kudus", "2026-01", "BBNKB TAHUN 2026"], ["Jepara", "2026-01", "BBNKB TAHUN 2026"]
    ]);
  });

  it("takes the month of a table without one from its title or sheet name, and says so", () => {
    const rows: CellValue[][] = [["Kab/Kota", "Realisasi"], ["Kudus", 5]];
    expect(parse([["BULAN JANUARI 2026"], ...rows])[0]).toMatchObject({ periodRaw: "2026-01" });
    expect(parse([["BULAN JANUARI 2026"], ...rows])[0].notices).toBeUndefined();
    // Sheets are often copied without being renamed.
    expect(parse([["TAHUN 2026"], ...rows], "Februari")[0]).toMatchObject({ periodRaw: "2026-02", notices: [{ code: "period_from_title" }] });
    expect(() => parse([["JANUARI S.D. MARET 2026"], ...rows])).toThrow(/Bulan untuk data/);
    expect(() => parse(rows)).toThrow(/Bulan untuk data/);
  });

  it("stores targets as targets, and refuses running totals", () => {
    const targets = parse([["TARGET PENDAPATAN TAHUN 2026"], ...table]);
    expect(targets[0]).toMatchObject({ grossRaw: null, targetRaw: 1, notices: [{ code: "read_as_target" }] });
    expect(() => parse([["TARGET DAN REALISASI TAHUN 2026"], ...table])).toThrow(/yang mana/);
    expect(() => parse([["REALISASI KUMULATIF TAHUN 2026"], ...table])).toThrow(/kumulatif/);
    expect(parse([["REALISASI S.D. MARET 2026"], ["Kab/Kota", "Realisasi"], ["Kudus", 1]])[0].notices).toMatchObject([{ code: "maybe_cumulative" }]);
    // Above a column for every month it only says how far the table goes.
    expect(parse([["REALISASI S.D. MARET 2026"], ...table])[0].notices).toBeUndefined();
    expect(parse([["REALISASI JANUARI S.D. MARET 2026"], ...table])[0].notices).toBeUndefined();
  });

  it("skips footnotes and signatures in any column", () => {
    const rows = parse([
      ["Kab/Kota", "Periode", "Nominal"], ["Kudus", "2026-01", 1], ["Catatan: data sementara"], [], [null, "Mengetahui,"], ["Kepala Bapenda", null, "Semarang, 5 Februari"]
    ]);
    expect(rows.map((row) => row.regionRaw)).toEqual(["Kudus"]);
  });

  it("names columns and sheets with figures that were not imported", () => {
    const [row] = parseUploadSheets([
      { name: "PKB", rows: [["No", "Kab/Kota", "Periode", "Nominal", "Denda PKB", "Selisih", "Jumlah Kendaraan"], [1, "Kudus", "2026-01", 5, 1, 2, 300]] },
      { name: "BBNKB", rows: [["Wilayah Kerja", "Uang Masuk"], ["Kudus", 7], ["Jepara", 8]] },
      { name: "Petunjuk", rows: [["Isi lembar pertama"]] }
    ]);
    expect(row.notices).toEqual([
      expect.objectContaining({ code: "column_ignored", message: expect.stringContaining('"Denda PKB", "Jumlah Kendaraan"') }),
      expect.objectContaining({ code: "sheet_ignored", message: expect.stringContaining('"BBNKB"') })
    ]);
  });

  it("uses a column called Jumlah when there is no better one", () => {
    expect(amounts([["Kab/Kota", "Periode", "Jumlah"], ["Kudus", "2026-01", 5]])).toEqual([["", "Kudus", "2026-01", 5]]);
  });
});

describe("units", () => {
  const gross = (rows: CellValue[][]) => parse(rows)[0].grossRaw;

  it.each<[string, number]>([
    ["(dalam ribuan rupiah)", 1e3], ["(Rp.000)", 1e3], ["(dalam Rp 000,-)", 1e3], ["Dalam Rp1.000,-", 1e3], ["(x 1.000)", 1e3], ["(Rp Jt)", 1e6],
    ["dalam jutaan rupiah", 1e6], ["Satuan: Juta Rupiah", 1e6], ["(Rp 000.000)", 1e6], ["(Rp M)", 1e9], ["(Rp miliar)", 1e9], ["(dalam Rp)", 1], ["Rp 1.500.000", 1], ["No. 000123", 1]
  ])("%s multiplies by %d", (title, factor) => {
    const table: CellValue[][] = [["Kab/Kota", "Periode", "Nominal"], ["Kudus", "2026-01", 5]];
    expect(gross([[title], ...table])).toBe(5 * factor);
    expect(gross([...table, ["Catatan: " + title]])).toBe(5 * factor);
  });

  it("in a heading belong to that column only", () => {
    const [row] = parse([["Kab/Kota", "Periode", "Target (Rp juta)", "Nominal (Rp)"], ["Kudus", "2026-01", 6, 5_000_000]]);
    expect(row).toMatchObject({ targetRaw: 6_000_000, grossRaw: 5_000_000, notices: [{ code: "amount_scaled", message: expect.stringContaining('Kolom "Target (Rp juta)"') }] });
  });

  it("make a single comma ambiguous unless the file shows what it means", () => {
    const rows: CellValue[][] = [["Kab/Kota", "Periode", "Nominal (miliar rupiah)"], ["Kudus", "2026-01", "1,234"], ["Jepara", "2026-01", "0,125"], ["Demak", "2026-01", "1.234"]];
    expect(parse(rows).map((row) => row.grossRaw)).toEqual([AMBIGUOUS_AMOUNT, 125_000_000, 1_234_000_000_000]);
    expect(parseUploadSheets([{ name: "CSV", rows, delimiter: ";" }]).map((row) => row.grossRaw)).toEqual([1_234_000_000, 125_000_000, 1_234_000_000_000]);
  });
});

describe("choosing the sheets", () => {
  const table = (region: string) => [["Wilayah", "Periode", "Nominal"], [region, "2026-01", 1]] as CellValue[][];
  const regions = (sheets: UploadSheet[]) => parseUploadSheets(sheets).map((row) => row.regionRaw);

  it("reads only the importable sheet of our own export", () => {
    expect(regions([{ name: "Ringkasan", rows: table("Ringkasan") }, { name: "Data Impor", rows: table("Data Impor") }])).toEqual(["Data Impor"]);
  });

  it("reads every other visible sheet with a table and says where each row is", () => {
    const sheets: UploadSheet[] = [
      { name: "Arsip", rows: table("Arsip"), hidden: true },
      { name: "Catatan", rows: [["Halo"]] },
      { name: "PKB", rows: table("Kudus") },
      { name: "BPHTB", rows: table("Kudus") }
    ];
    expect(parseUploadSheets(sheets).map((row) => [row.typeHints, row.location, row.rowNumber])).toEqual([[["PKB"], "Lembar PKB, baris 2", 1], [["BPHTB"], "Lembar BPHTB, baris 2", 2]]);
  });

  it("explains what is missing", () => {
    expect(() => parse([["foo", "bar"], [1, 2]])).toThrow(/Judul kolom tidak dikenali/);
    expect(() => parse([["Wilayah", "Periode", "Nominal"]])).toThrow(/tidak berisi baris data/);
  });
});

describe("file content", () => {
  it("is recognised by its bytes, not its name", () => {
    expect(detectUploadKind(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).toBe("xlsx");
    expect(detectUploadKind(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe("xls");
    expect(detectUploadKind(Buffer.from("a;b\n1;2"))).toBe("csv");
    expect(detectUploadKind(Buffer.from([0x4d, 0x5a, 0, 1]))).toBe("unknown");
    expect(detectUploadKind(Buffer.alloc(0))).toBe("unknown");
  });

  it("explains how to convert a legacy .xls and rejects anything else", async () => {
    await expect(readUploadFile(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).rejects.toThrow(LEGACY_XLS_MESSAGE);
    await expect(readUploadFile(Buffer.from([0x25, 0x50, 0x44, 0x46, 0]))).rejects.toThrow(UNKNOWN_FILE_MESSAGE);
    await expect(readUploadFile(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("rusak")]))).rejects.toThrow(/Excel rusak/);
    const encrypted = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from("EncryptedPackage", "utf16le")]);
    await expect(readUploadFile(encrypted)).rejects.toThrow(ENCRYPTED_MESSAGE);
  });

  it("finds the separator of a CSV below titles that do not contain it", () => {
    expect(parseCsv('LAPORAN SETORAN\nTAHUN 2026\nwilayah,periode,nominal\nKudus,2026-01,"1,500"\nJepara,2026-01,20\n')).toMatchObject({ delimiter: ",", rows: { length: 5 } });
    expect(parseCsv("wilayah;periode;nominal\nKudus;2026-01;1,5\nJepara;2026-01;2,5\n").delimiter).toBe(";");
  });

  it("reads CSV from Indonesian Excel: semicolons, quotes, BOM and Windows line ends", () => {
    expect(parseCsv('\uFEFFwilayah;periode;nominal\r\n"Kab. ""Kudus""; Jateng";2026-01;1.500,50\r\n').rows).toEqual([
      ["wilayah", "periode", "nominal"],
      ['Kab. "Kudus"; Jateng', "2026-01", "1.500,50"]
    ]);
  });
});

describe("the size of a file", () => {
  const table = (regions: number, months: number): CellValue[][] => [
    ["Kabupaten/Kota", ...Array.from({ length: months }, (_, index) => `${2000 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`)],
    ...Array.from({ length: regions }, (_, index) => [`Kab. ${index}`, ...Array.from({ length: months }, (_, month) => 5000 - month)])
  ];

  it("counts figures, not lines", () => {
    expect(parse(table(514, 60))).toHaveLength(30_840);
    expect(() => parse(table(200, 180))).toThrow(/lebih dari 35\.000 angka. Pisahkan berkasnya/);
    expect(() => parseUploadSheets(["A", "B", "C"].map((name) => ({ name, rows: table(100, 120) })))).toThrow(/lebih dari 35\.000 angka/);
  });
});
