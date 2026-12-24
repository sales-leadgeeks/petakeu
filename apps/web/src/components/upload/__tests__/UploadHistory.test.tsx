import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../../../test/render";
import { UploadHistory, filterUploads, uploadPeriodLabel } from "../UploadHistory";

import type { UserRole } from "../../../lib/auth";
import type { UploadRecord } from "../../../types/upload";

let role: UserRole | null = "operator";
vi.mock("../../../lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/auth")>()),
  useAdminAccess: () => ({ role, isAdmin: role === "admin", token: null })
}));

let uploadsState: { data?: UploadRecord[]; isLoading: boolean; isError: boolean; error?: unknown } = { data: [], isLoading: false, isError: false };
const useUploadsArgs = vi.fn();
const refetch = vi.fn();
vi.mock("../../../hooks/useUploads", () => ({
  useUploads: (options: unknown) => {
    useUploadsArgs(options);
    return { ...uploadsState, refetch };
  }
}));

function upload(overrides: Partial<UploadRecord>): UploadRecord {
  return {
    uploadId: "up-1",
    filename: "laporan-januari.xlsx",
    mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 1024,
    status: "awaiting_confirmation",
    createdAt: "2026-09-01T03:00:00.000Z",
    updatedAt: "2026-09-01T03:00:00.000Z",
    hash: "h1",
    fileUrl: null,
    errorCount: 0,
    ...overrides
  };
}

const uploads: UploadRecord[] = [
  upload({
    uploadId: "up-1",
    filename: "laporan-januari.xlsx",
    status: "awaiting_confirmation",
    createdBy: "user-sub-42",
    summary: { totalRows: 3, validRows: 3, totalAmount: 10, periodRange: { from: "2026-01-01", to: "2026-03-01" } },
    approval: { workflowId: "wf-1", status: "under_review" }
  }),
  upload({ uploadId: "up-2", filename: "rekap-gagal.csv", status: "failed", approval: null }),
  upload({ uploadId: "up-3", filename: "final.xlsx", status: "persisted", createdBy: "user-sub-7" })
];

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderHistory(initialEntry = "/uploads?tab=riwayat", onOpenUpload = vi.fn()) {
  const result = renderWithProviders(
    <>
      <UploadHistory onOpenUpload={onOpenUpload} />
      <LocationProbe />
    </>,
    { initialEntries: [initialEntry] }
  );
  return { ...result, onOpenUpload };
}

describe("UploadHistory", () => {
  beforeEach(() => {
    role = "operator";
    uploadsState = { data: uploads, isLoading: false, isError: false };
    useUploadsArgs.mockReset();
    refetch.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lists uploads with status, uploader id, period and approval labels", () => {
    renderHistory();
    expect(useUploadsArgs).toHaveBeenLastCalledWith({ enabled: true });
    const rows = screen.getAllByTestId("upload-history-row");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByTestId("upload-history-status")).toHaveTextContent("Menunggu konfirmasi");
    expect(within(rows[0]).getByTestId("upload-history-created-by")).toHaveTextContent("user-sub-42");
    expect(within(rows[0]).getByTestId("upload-history-period")).toHaveTextContent(/Jan 2026 – Mar 2026/);
    expect(within(rows[0]).getByTestId("upload-history-approval")).toHaveTextContent("Dalam Tinjauan");
    expect(within(rows[1]).getByTestId("upload-history-approval")).toHaveTextContent("Belum diajukan");
    expect(screen.getByRole("columnheader", { name: "ID pengunggah" })).toHaveAttribute("title", "ID akun pengunggah (bukan nama tampilan)");
  });

  it("shows — when createdBy, periodRange and approval are absent", () => {
    uploadsState = { data: [upload({ uploadId: "up-9", filename: "lama.csv" })], isLoading: false, isError: false };
    renderHistory();
    const row = screen.getByTestId("upload-history-row");
    expect(within(row).getByTestId("upload-history-created-by")).toHaveTextContent("—");
    expect(within(row).getByTestId("upload-history-period")).toHaveTextContent("—");
    expect(within(row).getByTestId("upload-history-approval")).toHaveTextContent("—");
  });

  it("filters by status from ?status= and writes the filter back to the URL", async () => {
    renderHistory("/uploads?tab=riwayat&status=failed&upload=up-1");
    expect(screen.getAllByTestId("upload-history-row")).toHaveLength(1);
    expect(screen.getByText("rekap-gagal.csv")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Status"), "persisted");
    // persisted and confirmed share the "Tersimpan" label, so the confirmed upload matches.
    expect(screen.getAllByTestId("upload-history-row")).toHaveLength(1);
    expect(screen.getByText("final.xlsx")).toBeInTheDocument();
    const search = new URLSearchParams(screen.getByTestId("location").textContent ?? "");
    expect(search.get("status")).toBe("persisted");
    expect(search.get("tab")).toBe("riwayat");
    expect(search.get("upload")).toBe("up-1");
  });

  it("ignores an unknown ?status= value", () => {
    renderHistory("/uploads?status=bogus");
    expect(screen.getAllByTestId("upload-history-row")).toHaveLength(3);
  });

  it("searches by filename, upload id or uploader id via ?q=", async () => {
    renderHistory();
    await userEvent.type(screen.getByLabelText("Cari berkas"), "sub-7");
    expect(screen.getAllByTestId("upload-history-row")).toHaveLength(1);
    expect(screen.getByText("final.xlsx")).toBeInTheDocument();
    expect(new URLSearchParams(screen.getByTestId("location").textContent ?? "").get("q")).toBe("sub-7");
  });

  it("shows a filter-specific empty state when nothing matches", () => {
    renderHistory("/uploads?q=tidak-ada");
    expect(screen.getByText("Tidak ada unggahan yang cocok dengan filter.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no uploads", () => {
    uploadsState = { data: [], isLoading: false, isError: false };
    renderHistory();
    expect(screen.getByText("Belum ada unggahan.")).toBeInTheDocument();
  });

  it("shows the error state with a retry", async () => {
    uploadsState = { data: undefined, isLoading: false, isError: true, error: new Error("Server tidak tersedia") };
    renderHistory();
    expect(screen.getByRole("alert")).toHaveTextContent("Gagal memuat riwayat unggahan.");
    await userEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("resumes an upload when its row is chosen", async () => {
    const { onOpenUpload } = renderHistory();
    await userEvent.click(screen.getByRole("button", { name: "Buka unggahan rekap-gagal.csv" }));
    expect(onOpenUpload).toHaveBeenCalledWith("up-2");
    expect(onOpenUpload).toHaveBeenCalledTimes(1);
  });

  it("is hidden from viewers and does not fetch", () => {
    role = "viewer";
    renderHistory();
    expect(screen.getByTestId("upload-history-forbidden")).toBeInTheDocument();
    expect(useUploadsArgs).toHaveBeenLastCalledWith({ enabled: false });
    expect(screen.queryByTestId("upload-history-row")).not.toBeInTheDocument();
  });

  it("renders cards instead of a table on small screens", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    renderHistory();
    expect(screen.getAllByTestId("upload-history-card")).toHaveLength(3);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("history helpers", () => {
  it("formats a single-month period range once", () => {
    expect(uploadPeriodLabel(upload({ summary: { totalRows: 1, validRows: 1, totalAmount: 1, periodRange: { from: "2026-02-01", to: "2026-02-28" } } }))).toBe("Feb 2026");
    expect(uploadPeriodLabel(upload({ summary: { totalRows: 1, validRows: 1, totalAmount: 1, periodRange: {} } }))).toBe("—");
  });

  it("filters by status label and case-insensitive query", () => {
    expect(filterUploads(uploads, "", "LAPORAN").map((item) => item.uploadId)).toEqual(["up-1"]);
    expect(filterUploads(uploads, "persisted", "").map((item) => item.uploadId)).toEqual(["up-3"]);
  });
});
