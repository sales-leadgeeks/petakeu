import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../api/client";
import { renderWithProviders } from "../../test/render";
import { ReportsPage } from "../ReportsPage";

import type { ReportJob } from "../../types/report";

vi.mock("../../api/client", () => ({
  apiClient: {
    listReportJobs: vi.fn(),
    createReport: vi.fn(),
    repeatReport: vi.fn()
  }
}));

vi.mock("../../hooks/useRegions", () => ({
  useRegions: () => ({
    data: [
      { id: "11", name: "Aceh" },
      { id: "12", name: "Sumatera Utara" }
    ]
  })
}));

vi.mock("../../hooks/useRevenueTypes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/useRevenueTypes")>()),
  useRevenueTypes: () => ({ data: [{ code: "pkb", name: "PKB" }] })
}));

const province = (id: string, name: string, amounts: [number, number, number] | null) => ({
  provinceId: id, provinceName: name, grossAmount: amounts?.[0] ?? null, shareAmount: amounts?.[1] ?? null, netAmount: amounts?.[2] ?? null
});
vi.mock("../../hooks/useAnalytics", () => ({
  useMonthOverview: () => ({
    isPlaceholderData: false,
    isError: false,
    refetch: vi.fn(),
    data: {
      kpis: {
        grossTotal: 3_000_000_000.3, shareTotal: 300_000_000, netTotal: 2_700_000_000.3, reportingSubmitted: 2, reportingExpected: 61, unpublishedRegencies: 1
      },
      crossProvinceComparison: [
        province("11", "Aceh", [2_000_000_000, 200_000_000, 1_800_000_000]),
        province("12", "Sumatera Utara", [1_000_000_000.3, 100_000_000, 900_000_000.3]),
        province("13", "Sumatera Barat", null)
      ]
    }
  })
}));

const listReportJobs = vi.mocked(apiClient.listReportJobs);
const createReport = vi.mocked(apiClient.createReport);

function makeJob(id: number, status: ReportJob["status"]): ReportJob {
  return {
    jobId: `job-${id}`,
    period: "2026-07",
    regionIds: ["11"],
    format: "pdf",
    status,
    fileAvailable: status === "completed",
    requestedAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
}

function renderPage(isPublic = false) {
  return renderWithProviders(<ReportsPage period="2026-07" isPublic={isPublic} />, { initialEntries: ["/reports"] });
}

describe("ReportsPage", () => {
  beforeEach(() => {
    listReportJobs.mockReset();
    createReport.mockReset();
    listReportJobs.mockResolvedValue([makeJob(1, "completed"), makeJob(2, "failed")]);
  });

  it("explains the disabled submit button per state", async () => {
    let resolveCreate: (job: ReportJob) => void = () => undefined;
    createReport.mockReturnValue(new Promise<ReportJob>((resolve) => (resolveCreate = resolve)));
    renderPage();

    const submit = screen.getByRole("button", { name: "Buat laporan" });
    expect(submit).toBeDisabled();
    expect(screen.getByText("Pilih minimal satu provinsi")).toHaveAttribute("id", "report-submit-hint");
    expect(submit).toHaveAttribute("aria-describedby", "report-submit-hint");

    fireEvent.change(screen.getByRole("combobox", { name: "Jenis penerimaan" }), { target: { value: "pkb" } });
    fireEvent.click(screen.getByRole("option", { name: "Aceh" }));
    expect(submit).toBeEnabled();
    expect(screen.queryByText("Pilih minimal satu provinsi")).not.toBeInTheDocument();
    expect(submit).not.toHaveAttribute("aria-describedby");

    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByText("Laporan sedang dibuat…")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Menyiapkan…" })).toBeDisabled();
    expect(createReport).toHaveBeenCalledWith(expect.objectContaining({ regionIds: ["11"], provinceIds: ["11"], revenueTypes: ["pkb"] }));
    resolveCreate(makeJob(3, "queued"));
    await waitFor(() => expect(screen.queryByText("Laporan sedang dibuat…")).not.toBeInTheDocument());
  });

  it("makes a report again on the server, which knows all of its choices", async () => {
    const repeatReport = vi.mocked(apiClient.repeatReport).mockResolvedValue(makeJob(9, "queued"));
    listReportJobs.mockResolvedValue([{ ...makeJob(1, "completed"), fileAvailable: false, regionIds: [] }]);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Buat ulang/ }));
    await waitFor(() => expect(repeatReport).toHaveBeenCalledWith("job-1"));
    expect(createReport).not.toHaveBeenCalled();
  });

  it("fetches the job list once and filters it without refetching", async () => {
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId("report-job-row")).toHaveLength(2));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "failed" } });
    expect(screen.getAllByTestId("report-job-row")).toHaveLength(1);
    expect(listReportJobs).toHaveBeenCalledTimes(1);
    expect(listReportJobs).toHaveBeenCalledWith();
  });

  it("renders rupiah cells with the full value in title and a total row", () => {
    renderPage();
    const provinceTable = screen.getByLabelText("Tabel rincian realisasi per provinsi").querySelector("table")!;
    const acehRow = within(provinceTable).getByRole("row", { name: /Aceh/ });
    const titled = Array.from(acehRow.querySelectorAll("[title]")).map((node) => node.getAttribute("title"));
    expect(titled).toHaveLength(3);
    expect(titled[0]).toContain("2.000.000.000");
    const total = screen.getByTestId("province-total-row");
    const totalTitles = Array.from(total.querySelectorAll("[title]")).map((node) => node.getAttribute("title"));
    expect(totalTitles[0]).toContain("3.000.000.000");
    expect(totalTitles[1]).toContain("300.000.000");
    expect(totalTitles[2]).toContain("2.700.000.000");
    expect(within(provinceTable).getByRole("row", { name: /Sumatera Barat/ })).toHaveTextContent("Belum lapor");
  });

  it("shows the same totals on the cards as in the table, with the effective share", () => {
    renderPage();
    const card = (title: string) => screen.getByText(title).parentElement!.parentElement!;
    expect(card("Total Bruto").querySelector("[title]")?.getAttribute("title")).toContain("3.000.000.000");
    expect(card("Bagian Provinsi (10%)")).toBeInTheDocument();
    expect(card("Wilayah Melapor")).toHaveTextContent("2/61");
    expect(screen.getByText(/1 wilayah belum dipublikasikan/)).toBeInTheDocument();
  });

  it("hides jobs and the province table for public viewers", () => {
    renderPage(true);
    expect(screen.queryByText("Laporan saya")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Tabel rincian realisasi per provinsi")).not.toBeInTheDocument();
    expect(listReportJobs).not.toHaveBeenCalled();
  });
});
