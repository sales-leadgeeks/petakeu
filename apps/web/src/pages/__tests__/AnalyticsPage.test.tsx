import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsPage } from "../AnalyticsPage";
import { renderWithProviders } from "../../test/render";
import { __resetFocusTrapStackForTests } from "../../hooks/useFocusTrap";
import { emptyOverview, regionMetric } from "../../test/revenue-fixtures";

import type { AnalyticsOverview } from "../../types/analytics";

const analyticsState = vi.hoisted(() => ({ result: {} as Record<string, unknown>, params: undefined as unknown }));

vi.mock("../../hooks/useAnalytics", () => ({
  useAnalytics: (params: unknown) => {
    analyticsState.params = params;
    return analyticsState.result;
  }
}));
vi.mock("../../hooks/useRegions", () => ({ useRegions: () => ({ data: [] }) }));
vi.mock("../../components/dashboard/SavedViewsMenu", () => ({ SavedViewsMenu: () => null }));
vi.mock("../../hooks/useRevenueTypes", () => ({ useRevenueTypes: () => ({ data: [{ code: "pkb", name: "PKB" }] }) }));
vi.mock("../../api/client", () => ({
  apiClient: {
    getReportingMatrixDetail: vi.fn().mockResolvedValue({
      status: "reported", grossAmount: 1000, shareAmount: 100, netAmount: 900, targetAmount: null, isPublished: false,
      importMetadata: { filename: "a.xlsx", importedBy: "op" }, validationFindings: [{ message: "Nominal dikalikan 1.000" }], note: null
    })
  }
}));

function overview(): AnalyticsOverview {
  return {
    ...emptyOverview("2025-08"),
    monthlyTrend: [{ period: "2025-08", actual: 100, target: 200, targetedGross: 100, variance: -100, reportedRegencies: 1 }],
    topRegions: [regionMetric({ regionName: "Kota Contoh", rankingValue: 12.5 })],
    crossProvinceComparison: [
      {
        provinceId: "p1", provinceName: "Bali", actual: null, grossAmount: null, shareAmount: null, netAmount: null, target: 500, variance: null,
        achievementPercentage: null, growthPercentage: null, expectedRegencies: 9, reportedRegencies: 0, coveragePercentage: 0
      }
    ],
    reportingMatrix: {
      periods: ["2025-08"],
      regions: [{ regionId: "r1", regionName: "Kota Contoh", months: [{ period: "2025-08", status: "reported", actual: 1000, isPublished: false }] }]
    }
  };
}

function ready(data: AnalyticsOverview) {
  analyticsState.result = { data, dataUpdatedAt: Date.UTC(2025, 8, 1), isLoading: false, isError: false, isFetching: false, error: null, refetch: vi.fn() };
}

describe("AnalyticsPage", () => {
  beforeEach(() => {
    __resetFocusTrapStackForTests();
    ready(overview());
  });

  it("shows QueryState loading and error instead of ad-hoc markup", () => {
    analyticsState.result = { data: undefined, isLoading: true, isError: false, isFetching: true, error: null, refetch: vi.fn() };
    const { unmount } = renderWithProviders(<AnalyticsPage period="2025-08" />);
    expect(screen.getByText("Memuat analitik…")).toHaveAttribute("aria-busy", "true");
    unmount();

    analyticsState.result = { data: undefined, isLoading: false, isError: true, isFetching: false, error: new Error("boom"), refetch: vi.fn() };
    renderWithProviders(<AnalyticsPage period="2025-08" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Data analitik belum dapat dimuat");
  });

  it("asks for a filter change when neither reports nor targets exist, instead of showing zeros", () => {
    ready(emptyOverview());
    renderWithProviders(<AnalyticsPage period="2025-08" />);
    expect(screen.getByText("Belum ada data analitik")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Jenis penerimaan" })).toBeInTheDocument();
  });

  it("describes missing figures as missing and labels the criterion of the figures shown", () => {
    // Until the new ranking has arrived, the old one keeps its own label.
    const { unmount } = renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics?rank=growth"] });
    expect(screen.queryByText(/menurut pertumbuhan pada rentang terpilih/)).not.toBeInTheDocument();
    unmount();
    const shown = analyticsState.result.data as AnalyticsOverview;
    ready({ ...shown, filters: { ...shown.filters, rankingCriterion: "growth" } });
    renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics?rank=growth"] });
    expect(screen.getByText("Belum lapor", { selector: "p" })).toBeInTheDocument();
    const bali = within(screen.getByLabelText("Tabel perbandingan analitik")).getByRole("row", { name: /Bali/ });
    expect(bali).toHaveTextContent("0/9 (0%)");
    expect(bali).not.toHaveTextContent("Rp 0");
    expect(screen.getByText(/menurut pertumbuhan pada rentang terpilih/)).toBeInTheDocument();
    expect(screen.getByText("+12,5%")).toBeInTheDocument();
  });

  it("puts the revenue type in the URL together with the other filters", () => {
    renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics?basis=net"] });
    fireEvent.change(screen.getByRole("combobox", { name: "Jenis penerimaan" }), { target: { value: "pkb" } });
    expect(analyticsState.params).toMatchObject({ revenueTypes: ["pkb"], amountBasis: "net" });
  });

  describe("reporting detail drawer", () => {
    function openDrawer() {
      renderWithProviders(<AnalyticsPage period="2025-08" />);
      const trigger = screen.getByRole("button", { name: /Lihat detail Kota Contoh/ });
      trigger.focus();
      fireEvent.click(trigger);
      return trigger;
    }

    it("is a labelled modal dialog and focuses the close button", () => {
      openDrawer();
      const dialog = screen.getByRole("dialog", { name: "Detail pelaporan" });
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(screen.getByRole("button", { name: "Tutup detail pelaporan" })).toHaveFocus();
    });

    it("shows the stored figures, where they came from, and that they are not public yet", async () => {
      openDrawer();
      const dialog = within(screen.getByRole("dialog", { name: "Detail pelaporan" }));
      expect(await dialog.findByText("Belum dipublikasikan")).toBeInTheDocument();
      expect(dialog.getByText("a.xlsx")).toBeInTheDocument();
      expect(dialog.getByText("Nominal dikalikan 1.000")).toBeInTheDocument();
    });

    it("closes on Escape and returns focus to the matrix cell", () => {
      const trigger = openDrawer();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it("keeps Tab inside the dialog", () => {
      openDrawer();
      const dialog = screen.getByRole("dialog", { name: "Detail pelaporan" });
      const close = screen.getByRole("button", { name: "Tutup detail pelaporan" });
      close.focus();
      fireEvent.keyDown(document, { key: "Tab" });
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    });
  });
});
