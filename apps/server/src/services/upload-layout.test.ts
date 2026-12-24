import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { MERGED_AMOUNT, UNCALCULATED_FORMULA } from "./upload-amount";
import { LEGACY_XLS_MESSAGE, UNKNOWN_FILE_MESSAGE, detectUploadKind, parseCsv, readUploadFile, type CellValue, type UploadSheet } from "./upload-file";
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

  it("refuses two columns for the same month, such as target next to realisation", () => {
    expect(() => parse([
      ["Kabupaten", "Januari 2026", "Januari 2026"],
      [null, "Target", "Realisasi"],
      ["Kudus", 100, 90]
    ])).toThrow(/lebih dari satu kolom/);
  });
});

describe("one column per revenue type", () => {
  it("becomes one row per type", () => {
    const rows = parse([["Kabupaten", "Periode", "PKB", "BBNKB", "PBB-P2"], ["Kudus", "2026-01", 10, null, 30]]);
    expect(rows.map((row) => [row.revenueTypeRaw, row.grossRaw, row.location])).toEqual([["PKB", 10, "Baris 2, kolom PKB"], ["PBB-P2", 30, "Baris 2, kolom PBB-P2"]]);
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
    expect(row).toMatchObject({ grossRaw: expected, unit: expect.objectContaining({ factor: expect.any(Number) }) });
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
    const [good, bad] = parseUploadSheets([{ name: "CSV", delimited: true, rows: [["wilayah", "periode", "nominal"], ["Kudus", "2026-01", "1500000"], ["Jepara", "2026-01", "1", "500", "000"]] }]);
    expect(good.problem).toBeUndefined();
    expect(bad.problem).toMatch(/lebih banyak isian/);
  });

  it("reads formulas that add up to zero, reports uncalculated ones, and does not multiply merged amounts", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("2026");
    sheet.addRow(["Kabupaten", "Jan", "Feb", "Mar"]);
    sheet.addRow(["Kudus", { formula: "0+0", result: 0 }, { formula: "A1" }, 7]);
    sheet.addRow(["Jepara", 900, null, null]);
    sheet.mergeCells("B3:D3");
    const rows = parseUploadSheets(await readUploadFile(Buffer.from(await book.xlsx.writeBuffer())));
    expect(rows.filter((row) => row.regionRaw === "Kudus").map((row) => row.grossRaw)).toEqual([0, UNCALCULATED_FORMULA, 7]);
    expect(rows.filter((row) => row.regionRaw === "Jepara").map((row) => row.grossRaw)).toEqual([MERGED_AMOUNT, MERGED_AMOUNT, MERGED_AMOUNT]);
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
    expect(parseUploadSheets(sheets).map((row) => [row.sheetName, row.location, row.rowNumber])).toEqual([["PKB", "Lembar PKB, baris 2", 1], ["BPHTB", "Lembar BPHTB, baris 2", 2]]);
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
    await expect(readUploadFile(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("rusak")]))).rejects.toThrow(/rusak atau dilindungi/);
  });

  it("reads CSV from Indonesian Excel: semicolons, quotes, BOM and Windows line ends", () => {
    expect(parseCsv('\uFEFFwilayah;periode;nominal\r\n"Kab. ""Kudus""; Jateng";2026-01;1.500,50\r\n')).toEqual([
      ["wilayah", "periode", "nominal"],
      ['Kab. "Kudus"; Jateng', "2026-01", "1.500,50"]
    ]);
  });
});
