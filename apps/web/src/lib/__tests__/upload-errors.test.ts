import { describe, expect, it } from "vitest";

import { collectInvalidRows, csvCell, invalidRowsFilename, invalidRowsToCsv } from "../upload-errors";

import type { StagedUploadRow, UploadValidationFinding } from "../../types/upload";

function row(rowNumber: number, findings: UploadValidationFinding[]): StagedUploadRow {
  return {
    rowId: `r${rowNumber}`,
    rowNumber,
    location: null,
    regionRaw: null,
    regionInFile: null,
    revenueType: null, revenueTypeRaw: null,
    excluded: false,
    unchanged: false,
    revision: 1,
    regionId: null,
    regionCode: null,
    regionName: null,
    province: null,
    period: null,
    grossAmount: null,
    shareAmount: null,
    netAmount: null,
    targetAmount: null,
    source: null,
    findings
  };
}

describe("collectInvalidRows", () => {
  it("flattens findings of every row, sorted by row then severity, with — for a missing column/code", () => {
    const rows = [
      row(7, [{ findingId: "f3", severity: "warning", column: "periode", code: "FUTURE_PERIOD", message: "Periode di masa depan" }]),
      row(2, [
        { findingId: "f2", severity: "warning", column: "", message: "Nominal tidak wajar" },
        { findingId: "f1", severity: "error", column: "kode_daerah", code: "REGION_NOT_FOUND", message: "Wilayah tidak dikenal" }
      ]),
      row(3, [])
    ];
    expect(collectInvalidRows(rows)).toEqual([
      { rowNumber: 2, place: "Baris 2", column: "kode_daerah", code: "REGION_NOT_FOUND", severity: "error", message: "Wilayah tidak dikenal" },
      { rowNumber: 2, place: "Baris 2", column: "—", code: "—", severity: "warning", message: "Nominal tidak wajar" },
      { rowNumber: 7, place: "Baris 7", column: "periode", code: "FUTURE_PERIOD", severity: "warning", message: "Periode di masa depan" }
    ]);
  });

  it("returns an empty list when no row has findings", () => {
    expect(collectInvalidRows([row(1, []), row(2, [])])).toEqual([]);
    expect(collectInvalidRows([])).toEqual([]);
  });
});

describe("invalidRowsToCsv", () => {
  it("starts with a UTF-8 BOM, uses ; and CRLF, and translates the severity", () => {
    const csv = invalidRowsToCsv([{ rowNumber: 4, place: "Baris 4", column: "nominal", code: "NEGATIVE", severity: "error", message: "Nominal negatif" }]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe("Letak;Kolom;Kode;Tingkat;Alasan\r\nBaris 4;nominal;NEGATIVE;Kesalahan;Nominal negatif\r\n");
  });

  it("emits only the BOM and header for an empty set", () => {
    expect(invalidRowsToCsv([])).toBe("\uFEFFLetak;Kolom;Kode;Tingkat;Alasan\r\n");
  });

  it("neutralises spreadsheet formulas in every leading-character form", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+1+1")).toBe("\"'+1+1\"");
    expect(csvCell("-2+3")).toBe("\"'-2+3\"");
    expect(csvCell("@SUM(A1)")).toBe("\"'@SUM(A1)\"");
    expect(csvCell("\tcmd")).toBe("\"'\tcmd\"");
    const csv = invalidRowsToCsv([{ rowNumber: 1, place: "Baris 1", column: "=cmd", code: "—", severity: "warning", message: "@evil" }]);
    expect(csv).toContain("Baris 1;\"'=cmd\";—;Peringatan;\"'@evil\"");
  });

  it("quotes cells containing the delimiter, quotes or newlines", () => {
    expect(csvCell("a;b")).toBe("\"a;b\"");
    expect(csvCell("say \"hi\"")).toBe("\"say \"\"hi\"\"\"");
    expect(csvCell("line\nbreak")).toBe("\"line\nbreak\"");
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell(12)).toBe("12");
  });

  it("names the download after the upload", () => {
    expect(invalidRowsFilename("up-1")).toBe("baris-tidak-valid-up-1.csv");
  });
});
