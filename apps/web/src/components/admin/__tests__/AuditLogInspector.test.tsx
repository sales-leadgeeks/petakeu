import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../../api/client";
import { AuditLogInspector, auditExportFilename } from "../AuditLogInspector";
import { useAuditLogs } from "../../../hooks/useAuditLogs";
import { renderWithProviders } from "../../../test/render";

vi.mock("../../../hooks/useUsers", () => ({ useUsers: () => ({ data: [{ id: "admin-1", name: "Dewi Lestari", email: "admin@contoh.go.id" }] }) }));
vi.mock("../../../hooks/useAuditLogs", () => ({
  useAuditLogs: vi.fn()
}));

const mockedUseAuditLogs = vi.mocked(useAuditLogs);

describe("AuditLogInspector", () => {
  beforeEach(() => {
    mockedUseAuditLogs.mockReturnValue({
      data: {
        total: 1,
        data: [
          {
            id: "audit-1",
            timestamp: "2026-08-12T01:00:00.000Z",
            event: "report.requested",
            request_id: "request-1",
            user_id: "admin-1",
            user_name: "Dewi Lestari",
            action: "export",
            resource: "report",
            resource_id: "report-1",
            endpoint: "/api/reports/export",
            method: "POST",
            status_code: 201,
            ip_address: "127.0.0.1",
            user_agent: "vitest",
            details: { period: "2026-08", format: "pdf" }
          }
        ]
      },
      error: null,
      isError: false,
      isFetching: false,
      isPending: false,
      refetch: vi.fn()
    } as unknown as ReturnType<typeof useAuditLogs>);
  });

  it("renders audit records and applies exact-match filters", () => {
    renderWithProviders(<AuditLogInspector />);

    expect(screen.getByText("report.requested")).toBeInTheDocument();
    expect(screen.getByText("Dewi Lestari", { selector: "td *" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Peristiwa"), { target: { value: "upload.created" } });
    fireEvent.click(screen.getByRole("button", { name: "Terapkan filter" }));

    expect(mockedUseAuditLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: "upload.created", limit: 25, offset: 0 })
    );
  });

  it("reads applied filters and page from the URL and writes them back on apply", () => {
    mockedUseAuditLogs.mockReturnValue({
      data: { total: 100, data: [] },
      error: null,
      isError: false,
      isFetching: false,
      isPending: false,
      refetch: vi.fn()
    } as unknown as ReturnType<typeof useAuditLogs>);
    renderWithProviders(<AuditLogInspector />, { initialEntries: ["/admin/audit?event=login&page=3&from=2026-08-01T08:00"] });
    expect(mockedUseAuditLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: "login", from: new Date("2026-08-01T08:00").toISOString(), limit: 25, offset: 50 })
    );
    expect(screen.getByLabelText("Peristiwa")).toHaveValue("login");

    fireEvent.change(screen.getByLabelText("Peristiwa"), { target: { value: "upload.created" } });
    fireEvent.click(screen.getByRole("button", { name: "Terapkan filter" }));
    // Applying resets to page 1 (offset 0) and keeps the new filter in the URL-driven query.
    expect(mockedUseAuditLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: "upload.created", offset: 0 })
    );
  });

  it("shows an accessible empty state", () => {
    mockedUseAuditLogs.mockReturnValue({
      data: { total: 0, data: [] },
      error: null,
      isError: false,
      isFetching: false,
      isPending: false,
      refetch: vi.fn()
    } as unknown as ReturnType<typeof useAuditLogs>);

    renderWithProviders(<AuditLogInspector />);

    expect(screen.getByText("Tidak ada log yang cocok.").closest("[role=status]")).toBeInTheDocument();
  });

  it("shows only the alert when loading failed without data", () => {
    mockedUseAuditLogs.mockReturnValue({
      data: undefined,
      error: new Error("gagal"),
      isError: true,
      isFetching: false,
      isPending: false,
      refetch: vi.fn()
    } as unknown as ReturnType<typeof useAuditLogs>);

    renderWithProviders(<AuditLogInspector />);

    expect(screen.getByRole("alert")).toHaveTextContent("Log audit tidak dapat dimuat.");
    expect(screen.queryByText("Tidak ada log yang cocok.")).not.toBeInTheDocument();
    expect(screen.queryByText("Memuat log audit…")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  describe("Excel export", () => {
    const blob = new Blob(["x"]);

    beforeEach(() => {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: vi.fn(() => "blob:mock") });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: vi.fn() });
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("exports with applied ISO filters, not draft values", async () => {
      const exportSpy = vi.spyOn(apiClient, "exportAuditLogs").mockResolvedValue(blob);
      renderWithProviders(<AuditLogInspector />);

      fireEvent.change(screen.getByLabelText("Dari waktu"), { target: { value: "2026-08-01T08:00" } });
      fireEvent.change(screen.getByLabelText("Sampai waktu"), { target: { value: "2026-08-02T09:30" } });
      fireEvent.change(screen.getByLabelText("Peristiwa"), { target: { value: "applied.event" } });
      fireEvent.click(screen.getByRole("button", { name: "Terapkan filter" }));
      // Draft change after applying must not leak into the export.
      fireEvent.change(screen.getByLabelText("Peristiwa"), { target: { value: "draft.only" } });

      fireEvent.click(screen.getByRole("button", { name: "Ekspor Excel" }));

      await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
      expect(exportSpy).toHaveBeenCalledWith({
        event: "applied.event",
        from: new Date("2026-08-01T08:00").toISOString(),
        to: new Date("2026-08-02T09:30").toISOString()
      });
      await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock"));
    });

    it("shows an alert when the export fails", async () => {
      vi.spyOn(apiClient, "exportAuditLogs").mockRejectedValue(new Error("boom"));
      renderWithProviders(<AuditLogInspector />);

      fireEvent.click(screen.getByRole("button", { name: "Ekspor Excel" }));

      expect(await screen.findByText("Ekspor log audit gagal.")).toBeInTheDocument();
    });

    it("warns when more than 50,000 logs match", () => {
      mockedUseAuditLogs.mockReturnValue({
        data: { total: 50001, data: [] },
        error: null,
        isError: false,
        isFetching: false,
        isPending: false,
        refetch: vi.fn()
      } as unknown as ReturnType<typeof useAuditLogs>);
      renderWithProviders(<AuditLogInspector />);

      expect(screen.getByText(/Hanya 50\.000 log terbaru yang diekspor/)).toBeInTheDocument();
    });

    it("disables the button when there are no logs", () => {
      mockedUseAuditLogs.mockReturnValue({
        data: { total: 0, data: [] },
        error: null,
        isError: false,
        isFetching: false,
        isPending: false,
        refetch: vi.fn()
      } as unknown as ReturnType<typeof useAuditLogs>);
      renderWithProviders(<AuditLogInspector />);

      expect(screen.getByRole("button", { name: "Ekspor Excel" })).toBeDisabled();
    });

    it("builds the filename in Asia/Jakarta time", () => {
      expect(auditExportFilename(new Date("2026-08-12T17:05:00.000Z"))).toBe("petakeu-audit-log-20260813-0005.xlsx");
    });
  });
});
