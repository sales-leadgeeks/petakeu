import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InvalidRowsTable } from "../InvalidRowsTable";

import type { InvalidRowItem } from "../../../lib/upload-errors";

const items: InvalidRowItem[] = [
  { rowNumber: 2, place: "Baris 2", column: "kode_daerah", code: "REGION_NOT_FOUND", severity: "error", message: "Wilayah tidak dikenal" },
  { rowNumber: 11, place: "Baris 11", column: "—", code: "—", severity: "warning", message: "Nominal tidak wajar" }
];

describe("InvalidRowsTable", () => {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:invalid-rows");
  const revokeObjectURL = vi.fn();
  let clicked: HTMLAnchorElement[] = [];

  beforeEach(() => {
    clicked = [];
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("renders one row per finding with Letak / Kolom / Alasan / Tingkat", () => {
    render(<InvalidRowsTable items={items} uploadId="up-1" />);
    expect(screen.getByRole("heading", { name: "Rincian Baris Tidak Valid" })).toBeInTheDocument();
    const headers = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["Letak", "Kolom", "Alasan", "Tingkat"]);
    const rows = screen.getAllByTestId("invalid-row");
    expect(rows).toHaveLength(2);
    const firstCells = within(rows[0]).getAllByRole("cell");
    expect(firstCells[0]).toHaveTextContent("2");
    expect(firstCells[0]).toHaveClass("tabular-nums");
    expect(firstCells[1]).toHaveTextContent("kode_daerah");
    expect(firstCells[2]).toHaveTextContent("Wilayah tidak dikenal");
    expect(firstCells[3]).toHaveTextContent("Kesalahan");
    expect(within(rows[1]).getAllByRole("cell")[3]).toHaveTextContent("Peringatan");
  });

  it("downloads a BOM-prefixed CSV named after the upload", async () => {
    render(<InvalidRowsTable items={items} uploadId="up-1" />);
    await userEvent.click(screen.getByRole("button", { name: "Unduh CSV baris tidak valid" }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe("text/csv;charset=utf-8");
    // jsdom's Blob has no arrayBuffer(); read it the way a browser without it would.
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    const bytes = new Uint8Array(buffer);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    expect(text).toContain("2;kode_daerah;REGION_NOT_FOUND;Kesalahan;Wilayah tidak dikenal");
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe("baris-tidak-valid-up-1.csv");
    expect(clicked[0].href).toBe("blob:invalid-rows");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:invalid-rows");
  });

  it("shows an empty message and disables the download when there are no findings", () => {
    render(<InvalidRowsTable items={[]} uploadId="up-1" />);
    expect(screen.getByText("Tidak ada temuan validasi pada baris berkas ini.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unduh CSV baris tidak valid" })).toBeDisabled();
  });
});
