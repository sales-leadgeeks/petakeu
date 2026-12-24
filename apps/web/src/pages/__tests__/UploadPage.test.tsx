import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAuthForTests } from "../../lib/auth";
import { ApiHttpError, apiClient } from "../../api/client";
import { renderWithProviders } from "../../test/render";
import { UploadPage } from "../UploadPage";

import type { StagedUploadRow, UploadRecord, UploadRowsPage, UploadStatus } from "../../types/upload";


vi.mock("../../hooks/useRevenueTypes", () => ({ useRevenueTypes: () => ({ data: [{ code: "setoran", name: "Setoran" }, { code: "pkb", name: "PKB" }] }) }));
vi.mock("../../hooks/useMe", () => ({ useMe: () => ({ data: undefined }) }));
vi.mock("../../hooks/useApprovals", () => ({
  usePeriodLocks: () => ({ data: [], refetch: vi.fn() }),
  useApprovalActions: () => ({ submit: { mutate: vi.fn(), isPending: false, isError: false, error: null, reset: vi.fn() } })
}));

type QueryStub<T> = { data: T | undefined; isLoading: boolean; isError: boolean; isFetching: boolean; error: unknown; refetch: () => Promise<unknown> };
function stub<T>(data: T | undefined, overrides: Partial<QueryStub<T>> = {}): QueryStub<T> {
  return { data, isLoading: false, isError: false, isFetching: false, error: null, refetch: vi.fn(() => Promise.resolve()), ...overrides };
}

let uploadState: QueryStub<UploadRecord> = stub<UploadRecord>(undefined);
let pageRowsState: QueryStub<UploadRowsPage> = stub<UploadRowsPage>(undefined);
let allRowsState: QueryStub<UploadRowsPage> = stub<UploadRowsPage>(undefined);
let uploadsState: QueryStub<UploadRecord[]> = stub<UploadRecord[]>([]);

vi.mock("../../hooks/useUploads", () => ({
  useUpload: () => uploadState,
  useUploadRows: () => pageRowsState,
  useAllUploadRows: () => allRowsState,
  useUploads: () => uploadsState
}));

function stagedRow(rowNumber: number, findings: StagedUploadRow["findings"] = [], overrides: Partial<StagedUploadRow> = {}): StagedUploadRow {
  return {
    rowId: `row-${rowNumber}`,
    rowNumber,
    location: null,
    revision: 1,
    regionId: "r1",
    regionCode: "3301",
    regionName: "Cilacap",
    regionRaw: "Cilacap",
    regionInFile: "Cilacap",
    province: "Jawa Tengah",
    period: "2026-07",
    revenueType: "setoran",
    revenueTypeRaw: null,
    grossAmount: 1000,
    shareAmount: 100,
    netAmount: 900,
    targetAmount: 1200,
    source: null,
    excluded: false,
    unchanged: false,
    findings,
    ...overrides
  };
}

function record(status: UploadStatus, overrides: Partial<UploadRecord> = {}): UploadRecord {
  return {
    uploadId: "up-1",
    filename: "laporan.csv",
    mimetype: "text/csv",
    size: 10,
    status,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    hash: "h",
    fileUrl: null,
    errorCount: 0,
    approval: null,
    ...overrides
  };
}

const pageRows = [stagedRow(1), stagedRow(2, [{ findingId: "f-err", severity: "error", column: "kode_daerah", code: "REGION_NOT_FOUND", message: "Wilayah tidak dikenal" }])];
// Row 40 lives on another page: the invalid-rows table must still list it.
const allRows = [...pageRows, stagedRow(40, [{ findingId: "f-warn", severity: "warning", column: "periode", message: "Periode di masa depan" }])];

function rowsPage(rows: StagedUploadRow[], total = rows.length, totalPages = 1): UploadRowsPage {
  return { data: rows, meta: { page: 1, pageSize: 25, total, totalPages } };
}

function setUpload(status: UploadStatus | null, rows: StagedUploadRow[] = []) {
  uploadState = status ? stub(record(status, { rowCount: rows.length })) : stub<UploadRecord>(undefined);
  pageRowsState = stub(rowsPage(rows.filter((row) => row.rowNumber < 25), rows.length, rows.some((row) => row.rowNumber >= 25) ? 2 : 1));
  allRowsState = stub(rowsPage(rows, rows.length));
}

function mockMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(entry = "/uploads?upload=up-1") {
  return renderWithProviders(
    <>
      <UploadPage />
      <LocationProbe />
    </>,
    { initialEntries: [entry] }
  );
}

function currentSearch(): URLSearchParams {
  return new URLSearchParams(screen.getByTestId("location").textContent ?? "");
}

function activeStep(): string {
  const steps = screen.getAllByTestId("upload-step");
  const active = steps.filter((step) => step.getAttribute("aria-current") === "step");
  expect(active).toHaveLength(1);
  return `${steps.indexOf(active[0])}:${active[0].textContent?.replace(/^\d/, "")}`;
}

describe("UploadPage phases (stepper, label and progress agree)", () => {
  beforeEach(() => {
    setAuthForTests("operator");
    mockMatchMedia(true);
    setUpload(null);
    uploadsState = stub<UploadRecord[]>([]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("idle: step Unggah, no progress bar yet, four steps without Parse", () => {
    renderPage("/uploads");
    expect(screen.getAllByTestId("upload-step").map((step) => step.textContent?.replace(/^\d/, ""))).toEqual(["Unggah", "Validasi", "Tinjau & Koreksi", "Konfirmasi"]);
    expect(activeStep()).toBe("0:Unggah");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText(/Unggah → Validasi → Tinjau & Koreksi → Konfirmasi/)).toBeInTheDocument();
    expect(screen.queryByText(/Parse/)).not.toBeInTheDocument();
  });

  it("uploading: step Unggah at 0 % while the file is sent", async () => {
    vi.spyOn(apiClient, "uploadFile").mockReturnValue(new Promise(() => undefined));
    const { container } = renderPage("/uploads");
    const input = container.querySelector<HTMLInputElement>("#upload-file");
    if (!input) throw new Error("file input missing");
    fireEvent.change(input, { target: { files: [new File(["a"], "data.csv", { type: "text/csv" })] } });
    const bar = await screen.findByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(bar).toHaveAttribute("aria-valuetext", "Mengunggah berkas");
    expect(activeStep()).toBe("0:Unggah");
  });

  const statusCases: Array<[string, UploadStatus | null, StagedUploadRow[], string, string, string]> = [
    ["status not loaded yet", null, [], "1:Validasi", "33", "Memvalidasi berkas"],
    ["server parsing", "parsing", [], "1:Validasi", "33", "Memvalidasi berkas"],
    ["review", "awaiting_confirmation", pageRows, "2:Tinjau & Koreksi", "67", "Menunggu tinjauan dan konfirmasi"],
    ["server committing", "committing", pageRows, "3:Konfirmasi", "100", "Menyimpan data"],
    ["done", "persisted", pageRows, "3:Konfirmasi", "100", "Tersimpan"],
    ["failed", "failed", [], "1:Validasi", "33", "Gagal diproses"],
    ["cancelled", "cancelled", pageRows, "2:Tinjau & Koreksi", "67", "Dibatalkan"]
  ];

  it.each(statusCases)("%s → %s, %s %%, %s", (_name, status, rows, step, percent, label) => {
    setUpload(status, rows);
    if (status === null) uploadState = stub<UploadRecord>(undefined, { isLoading: true });
    renderPage();
    expect(activeStep()).toBe(step);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", percent);
    expect(bar).toHaveAttribute("aria-valuetext", label);
    expect(screen.getByTestId("upload-phase-label")).toHaveTextContent(label);
  });

  it("committing: a confirmation in flight moves to Konfirmasi with the same label", async () => {
    setUpload("awaiting_confirmation", [stagedRow(1)]);
    vi.spyOn(apiClient, "confirmUpload").mockReturnValue(new Promise(() => undefined));
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Konfirmasi & simpan" }));
    expect(activeStep()).toBe("3:Konfirmasi");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByTestId("upload-phase-label")).toHaveTextContent("Menyimpan data");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "Menyimpan data");
  });
});

describe("UploadPage review layout and invalid rows", () => {
  beforeEach(() => {
    setAuthForTests("operator");
    setUpload("awaiting_confirmation", allRows);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders cards and no table on small screens", () => {
    mockMatchMedia(false);
    renderPage();
    expect(screen.getAllByTestId("review-row-card")).toHaveLength(2);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nama wilayah baris 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Simpan perubahan baris 2" })).toBeInTheDocument();
  });

  it("renders the table and no cards from the md breakpoint", () => {
    mockMatchMedia(true);
    renderPage();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.queryByTestId("review-row-card")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nama wilayah baris 2" })).toBeInTheDocument();
  });

  it("defaults to the table when matchMedia is unavailable", () => {
    vi.stubGlobal("matchMedia", undefined);
    renderPage();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("saves a corrected row from a card", async () => {
    mockMatchMedia(false);
    const update = vi.spyOn(apiClient, "updateUploadRow").mockResolvedValue(stagedRow(2));
    renderPage();
    const card = screen.getAllByTestId("review-row-card")[1];
    await userEvent.type(within(card).getByRole("textbox", { name: "Nama wilayah baris 2" }), "X");
    await userEvent.click(within(card).getByRole("button", { name: "Simpan perubahan baris 2" }));
    expect(update).toHaveBeenCalledWith("up-1", "row-2", expect.objectContaining({ regionName: "CilacapX", revision: 1 }));
  });

  it("shows one invalid-rows table covering every page with a CSV download", async () => {
    mockMatchMedia(true);
    renderPage();
    await userEvent.click(screen.getAllByRole("button", { name: /Lihat Rincian Validasi/ })[0]);
    expect(screen.getAllByText("Rincian Baris Tidak Valid")).toHaveLength(1);
    const items = screen.getAllByTestId("invalid-row");
    expect(items.map((item) => within(item).getAllByRole("cell")[0].textContent)).toEqual(["Baris 2", "Baris 40"]);
    expect(screen.getByRole("button", { name: "Unduh CSV baris tidak valid" })).toBeEnabled();
    expect(screen.getByTestId("upload-validation-summary")).toHaveTextContent("Validasi menemukan 1 kesalahan");
  });
});

describe("UploadPage row decisions", () => {
  beforeEach(() => {
    setAuthForTests("operator");
    mockMatchMedia(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends amounts exactly as typed, so the server reads them like a file", async () => {
    setUpload("awaiting_confirmation", [stagedRow(1, [], { grossAmount: 1250.5 })]);
    const update = vi.spyOn(apiClient, "updateUploadRow").mockResolvedValue(stagedRow(1));
    renderPage();
    const amount = screen.getByRole("textbox", { name: "Nominal bruto baris 1" });
    expect(amount).toHaveValue("1.250,5");
    await userEvent.clear(amount);
    await userEvent.type(amount, "1.500.000,75");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Jenis penerimaan baris 1" }), "PKB");
    await userEvent.click(screen.getByRole("button", { name: "Simpan perubahan baris 1" }));
    expect(update).toHaveBeenCalledWith("up-1", "row-1", { grossAmount: "1.500.000,75", revenueType: "pkb", revision: 1 });
  });

  it("lets a wrong row be left out and taken back", async () => {
    setUpload("awaiting_confirmation", [stagedRow(1), stagedRow(2, [], { excluded: true }), stagedRow(3, [], { unchanged: true }), stagedRow(4, [], { grossAmount: null })]);
    const update = vi.spyOn(apiClient, "updateUploadRow").mockResolvedValue(stagedRow(1));
    renderPage();
    expect(screen.getByTestId("upload-save-summary")).toHaveTextContent("Akan disimpan: 1 baris · sudah tersimpan: 1 · diabaikan: 1");
    expect(screen.getByRole("textbox", { name: "Nominal bruto baris 2" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Abaikan baris 1" }));
    expect(update).toHaveBeenLastCalledWith("up-1", "row-1", { excluded: true, revision: 1 });
    await userEvent.click(screen.getByRole("button", { name: "Pakai lagi baris 2" }));
    expect(update).toHaveBeenLastCalledWith("up-1", "row-2", { excluded: false, revision: 1 });
  });

  it("remembers the name from the file for a corrected region", async () => {
    setUpload("awaiting_confirmation", [stagedRow(1, [], { regionRaw: "Cilacap", regionInFile: "Kab Clcp" }), stagedRow(2)]);
    const alias = vi.spyOn(apiClient, "createRegionAlias").mockResolvedValue({ aliasId: "a", alias: "Kab Clcp", regionId: "r1" });
    const update = vi.spyOn(apiClient, "updateUploadRow").mockResolvedValue(stagedRow(1));
    renderPage();
    const remember = screen.getAllByRole("button", { name: /^Ingat/ });
    expect(remember).toHaveLength(1);
    await userEvent.click(remember[0]);
    expect(alias).toHaveBeenCalledWith({ alias: "Kab Clcp", regionId: "r1" });
    // Checking the file again applies it to the other rows.
    expect(update).toHaveBeenCalledWith("up-1", "row-1", { excluded: false, revision: 1 });
  });

  it("approves all warnings at once and asks again when the data changed meanwhile", async () => {
    const warning = (id: string) => ({ findingId: id, severity: "warning" as const, code: "duplicate_overwrite", column: "region", message: `Peringatan ${id}` });
    setUpload("awaiting_confirmation", [stagedRow(1, [warning("w1")]), stagedRow(2, [warning("w2")])]);
    const confirm = vi.spyOn(apiClient, "confirmUpload").mockRejectedValue(
      new ApiHttpError(409, "Data berubah sejak berkas ini diperiksa: 1 baris perlu ditinjau lagi sebelum disimpan.", { code: "UPLOAD_OUTDATED", rows: 1 })
    );
    renderPage();
    const save = screen.getByRole("button", { name: "Konfirmasi & simpan" });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "Setujui semua 2 peringatan" }));
    await userEvent.click(save);
    expect(confirm).toHaveBeenCalledWith("up-1", { acknowledgedWarningIds: ["w1", "w2"] });
    expect(await screen.findByTestId("upload-confirm-error")).toHaveTextContent("1 baris perlu ditinjau lagi");
    expect(screen.getByRole("checkbox", { name: "Setujui semua 2 peringatan" })).not.toBeChecked();
    expect(allRowsState.refetch).toHaveBeenCalled();
  });

  it("does not save while a typed correction is not stored yet", async () => {
    setUpload("awaiting_confirmation", [stagedRow(1), stagedRow(2)]);
    renderPage();
    const save = screen.getByRole("button", { name: "Konfirmasi & simpan" });
    expect(save).toBeEnabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Nominal bruto baris 2" }), "9");
    expect(save).toBeDisabled();
    expect(screen.getByTestId("upload-unsaved-notice")).toHaveTextContent("Perubahan belum disimpan: Baris 2.");
    await userEvent.click(screen.getByRole("button", { name: "Buang perubahan" }));
    expect(save).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "Nominal bruto baris 2" })).toHaveValue("1.000");
  });

  it("shows both figures before something stored is replaced", () => {
    const overwrite = { findingId: "w1", severity: "warning" as const, code: "duplicate_overwrite", column: "region", message: "Sudah ada data", details: { existingGross: 9_000_000, newGross: 5 } };
    setUpload("awaiting_confirmation", [stagedRow(1, [overwrite])]);
    renderPage();
    expect(within(screen.getByLabelText("Daftar peringatan")).getByText("Cilacap, Jul 2026: Rp 9.000.000 → Rp 5")).toBeInTheDocument();
    expect(screen.getAllByText("Rp 9.000.000 → Rp 5")).toHaveLength(1);
  });

  it("names the sheet and column where a figure stands, and lets an unknown type be replaced by Setoran", async () => {
    const unknown = { findingId: "e1", severity: "error" as const, code: "unknown_revenue_type", column: "revenue_type", message: "Jenis tidak dikenal" };
    setUpload("awaiting_confirmation", [stagedRow(7, [unknown], { location: "Lembar PKB, baris 3, kolom Jan", revenueTypeRaw: "Retribusi" }), stagedRow(8)]);
    const update = vi.spyOn(apiClient, "updateUploadRow").mockResolvedValue(stagedRow(7));
    renderPage();
    expect(screen.getByText("Lembar PKB, baris 3, kolom Jan")).toBeInTheDocument();
    const type = screen.getByRole("combobox", { name: "Jenis penerimaan baris 7" });
    expect(type).toHaveDisplayValue("Retribusi (tidak dikenal)");
    expect(screen.getByRole("combobox", { name: "Jenis penerimaan baris 8" })).toHaveDisplayValue("Setoran (bawaan)");
    await userEvent.selectOptions(type, "setoran");
    await userEvent.click(screen.getByRole("button", { name: "Simpan perubahan baris 7" }));
    expect(update).toHaveBeenLastCalledWith("up-1", "row-7", { revenueType: "setoran", revision: 1 });
  });

  it("explains why a file failed and what to do with an old .xls", async () => {
    uploadState = stub(record("failed", { errors: [{ row: 0, column: "file", message: "Judul kolom tidak dikenali." }] }));
    const { unmount } = renderPage();
    expect(screen.getByTestId("upload-failure-reason")).toHaveTextContent("Judul kolom tidak dikenali.");
    unmount();

    setUpload(null);
    const upload = vi.spyOn(apiClient, "uploadFile");
    const { container } = renderPage("/uploads");
    fireEvent.change(container.querySelector("#upload-file")!, { target: { files: [new File(["a"], "lama.xls")] } });
    expect(await screen.findByText(/simpan sebagai .xlsx/)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("UploadPage history tab", () => {
  beforeEach(() => {
    setAuthForTests("operator");
    mockMatchMedia(true);
    setUpload(null);
    uploadsState = stub<UploadRecord[]>([record("failed", { uploadId: "up-7", filename: "lama.csv" })]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("switches to Riwayat via ?tab=riwayat and keeps other params", async () => {
    renderPage("/uploads?period=2026-07");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Unggah", "Riwayat"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: "Riwayat" }));
    expect(screen.getByRole("tab", { name: "Riwayat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Riwayat unggahan");
    expect(currentSearch().get("tab")).toBe("riwayat");
    expect(currentSearch().get("period")).toBe("2026-07");
  });

  it("supports arrow-key navigation between tabs", async () => {
    renderPage("/uploads");
    screen.getByRole("tab", { name: "Unggah" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Riwayat" })).toHaveFocus();
    expect(currentSearch().get("tab")).toBe("riwayat");
  });

  it("resumes an upload from history: sets ?upload= and returns to the Unggah tab", async () => {
    renderPage("/uploads?tab=riwayat&period=2026-07");
    await userEvent.click(screen.getByRole("button", { name: "Buka unggahan lama.csv" }));
    const search = currentSearch();
    expect(search.get("upload")).toBe("up-7");
    expect(search.get("tab")).toBeNull();
    expect(search.get("period")).toBe("2026-07");
    expect(screen.getByRole("tab", { name: "Unggah" })).toHaveAttribute("aria-selected", "true");
  });

  it("hides the tabs from viewers and ignores ?tab=riwayat", () => {
    setAuthForTests("viewer");
    renderPage("/uploads?tab=riwayat");
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.getByText("Tarik berkas Excel / CSV ke area ini")).toBeInTheDocument();
  });
});
