import { describe, expect, it } from "vitest";

import { LEGACY_XLS_MESSAGE, UNKNOWN_FILE_MESSAGE, detectUploadKind, parseCsv, readUploadFile, type CellValue } from "./upload-file";
import { normalizePeriod, parseUploadSheets } from "./upload-layout";

const parse = (rows: CellValue[][], name = "Sheet1") => parseUploadSheets([{ name, rows }]);
const amounts = (rows: CellValue[][], name?: string) =>
  parse(rows, name).map((row) => [row.provinceRaw, row.regionRaw || row.codeBpsRaw, normalizePeriod(row.periodRaw), row.grossRaw]);

describe("normalizePeriod", () => {
  it.each([
    ["2026-01", "2026-01"], ["2026-1", "2026-01"], ["2026/01", "2026-01"], ["202601", "2026-01"], ["01/2026", "2026-01"], ["1-2026", "2026-01"],
    ["2026-01-31", "2026-01"], ["31/01/2026", "2026-01"], ["Januari 2026", "2026-01"], ["JAN-26", "2026-01"], ["Agst 2026", "2026-08"],
    ["Nopember 2026", "2026-11"], [new Date(Date.UTC(2026, 0, 1)), "2026-01"], ["2026-01-01T00:00:00.000Z", "2026-01"],
    ["2026-13", null], ["2026", null], ["Triwulan I 2026", null], ["", null], [null, null], ["3026-01", null]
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
    expect(() => parse([["Kabupaten", "Jan", "Feb"], ["Kudus", 1, 2]])).toThrow(/Tahun untuk kolom bulan "Jan" tidak diketahui/);
    expect(() => parse([["Perbandingan 2025 dan 2026"], ["Kabupaten", "Jan"], ["Kudus", 1]])).toThrow(/Tahun/);
  });
});

describe("choosing the sheet", () => {
  it("prefers the importable sheet of our own export and otherwise takes the first table", () => {
    const table = (region: string) => [["Wilayah", "Periode", "Nominal"], [region, "2026-01", 1]] as CellValue[][];
    const first = (names: string[]) => parseUploadSheets(names.map((name) => ({ name, rows: name === "Kosong" ? [["Halo"]] : table(name) })))[0].regionRaw;
    expect(first(["Ringkasan", "Data Impor"])).toBe("Data Impor");
    expect(first(["Kosong", "Januari"])).toBe("Januari");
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
