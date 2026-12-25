import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../../api/client";
import * as downloads from "../../../lib/download";
import { renderWithProviders } from "../../../test/render";
import { UploadContents } from "../UploadContents";

import type { StagedUploadRow, UploadRecord } from "../../../types/upload";

const upload = {
  uploadId: "up-1", filename: "setoran.xlsx", status: "persisted", fileAvailable: true, warningCount: 1,
  summary: { totalRows: 2, validRows: 2, totalAmount: 1_250_000_000, periodRange: { from: "2026-05", to: "2026-05" } }
} as UploadRecord;
const row = (rowId: string, more: Partial<StagedUploadRow>) => ({ rowId, regionName: null, regionRaw: null, period: "2026-05", revenueType: "pkb", grossAmount: 5, excluded: false, unchanged: false, findings: [], ...more }) as unknown as StagedUploadRow;
const ROWS = [
  row("1", { regionName: "Kabupaten Kudus", grossAmount: 1_250_000_000, findings: [{ findingId: "w", severity: "warning", code: "x", message: "Rp 1 M akan diganti menjadi Rp 1,25 M" }] as StagedUploadRow["findings"] }),
  row("2", { regionName: "Kabupaten Pati", grossAmount: null }),
  row("3", { regionRaw: "Jumlah", excluded: true })
];

describe("what a saved upload holds", () => {
  const rows = vi.spyOn(apiClient, "getUploadRows");
  beforeEach(() => {
    vi.spyOn(apiClient, "getUpload").mockResolvedValue(upload);
    vi.spyOn(apiClient, "getRevenueTypes").mockResolvedValue([{ code: "pkb", name: "PKB" }] as Awaited<ReturnType<typeof apiClient.getRevenueTypes>>);
    rows.mockImplementation(async (_id, { page = 1, onlyFindings } = {}) => ({ data: onlyFindings ? ROWS.slice(0, 1) : ROWS, meta: { page, pageSize: 25, total: onlyFindings ? 1 : 30, totalPages: onlyFindings ? 1 : 2 } }));
  });
  afterEach(() => vi.clearAllMocks());

  it("shows an approver the sums, each row, and what the uploader agreed to", async () => {
    renderWithProviders(<UploadContents uploadId="up-1" />);
    const table = await screen.findByRole("table");
    const [, kudus, pati, total] = within(table).getAllByRole("row");
    expect(kudus).toHaveTextContent(/Kabupaten Kudus.*akan diganti menjadi Rp 1,25 M.*Mei 2026.*PKB.*Rp\s1\.250\.000\.000/);
    // Nothing reported is not zero.
    expect(pati).toHaveTextContent(/Kosong, tidak disimpan.*—/);
    expect(total).toHaveTextContent("Diabaikan, tidak disimpan");
    expect(screen.getByText("Total bruto").parentElement).toHaveTextContent(/Rp\s1,3\sM|Rp\s1,25\sM/);
  });

  it("goes through the pages, and from the first one again when only warnings are wanted", async () => {
    renderWithProviders(<UploadContents uploadId="up-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Berikutnya" }));
    expect(await screen.findByText("Halaman 2 dari 2")).toBeVisible();
    await userEvent.click(screen.getByRole("checkbox", { name: "Hanya baris dengan peringatan" }));
    await waitFor(() => expect(screen.queryByText("Kabupaten Pati")).toBeNull());
    expect(rows).toHaveBeenLastCalledWith("up-1", { page: 1, pageSize: 25, onlyFindings: true });
    expect(screen.queryByRole("navigation", { name: "Halaman baris" })).toBeNull();
  });

  it("offers the original file only to those who may have it", async () => {
    const save = vi.spyOn(downloads, "saveFile").mockImplementation(() => undefined);
    const file = new Blob(["x"]);
    vi.spyOn(apiClient, "downloadUploadFile").mockResolvedValue({ file, filename: "setoran.xlsx" });
    const { unmount } = renderWithProviders(<UploadContents uploadId="up-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Unduh berkas asli setoran.xlsx" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(file, "setoran.xlsx"));
    unmount();
    vi.spyOn(apiClient, "getUpload").mockResolvedValue({ ...upload, fileAvailable: false });
    renderWithProviders(<UploadContents uploadId="up-1" />);
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /Unduh berkas asli/ })).toBeNull();
  });
});
