import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsPage } from "../AnalyticsPage";
import { renderWithProviders } from "../../test/render";
import { __resetFocusTrapStackForTests } from "../../hooks/useFocusTrap";
import { emptyOverview, regionMetric } from "../../test/revenue-fixtures";

import type { AnalyticsOverview, AnalyticsReportingMatrix } from "../../types/analytics";
import type { Forecast, RegionForecast } from "../../types/forecast";

const analyticsState = vi.hoisted(() => ({ result: {} as Record<string, unknown>, params: undefined as unknown, forecast: {} as Record<string, unknown>, matrix: {} as Record<string, unknown>, matrixParams: undefined as unknown }));

vi.mock("../../hooks/useAnalytics", () => ({
  useAnalytics: (params: unknown) => {
    analyticsState.params = params;
    return analyticsState.result;
  },
  useForecast: () => analyticsState.forecast,
  useReportingMatrix: (params: unknown) => {
    analyticsState.matrixParams = params;
    return analyticsState.matrix;
  }
}));
const regions = vi.hoisted(() => ({ current: [] as Array<{ id: string; name: string }> }));
vi.mock("../../hooks/useRegions", () => ({ useRegions: () => ({ data: regions.current, status: "success" }) }));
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
    monthlyTrend: [{ period: "2025-08", actual: 100, cumulative: { actual: 100, target: 200, targetedGross: 100 }, target: 200, targetedGross: 100, variance: -100, reportedRegencies: 1 }],
    topRegions: [regionMetric({ regionName: "Kota Contoh", rankingValue: 12.5 })],
    crossProvinceComparison: [
      {
        provinceId: "p1", provinceName: "Bali", actual: null, grossAmount: null, shareAmount: null, netAmount: null, target: 500, variance: null,
        achievementPercentage: null, comparison: { current: null, previous: null, percentage: null, reason: "not_reported" }, expectedReports: 9, submittedReports: 0, coveragePercentage: 0
      }
    ]
  };
}
const MATRIX: AnalyticsReportingMatrix = {
  summary: { expected: 9, reported: 1, missing: 7, delayed: 1, pending: 0, coveragePercentage: 11.11 },
  periods: ["2025-08"],
  regions: [{ regionId: "r1", regionName: "Kota Contoh", total: 1000, months: [{ period: "2025-08", status: "reported", actual: 1000, isPublished: false }] }]
};

const loaded = (data: AnalyticsOverview | Forecast | AnalyticsReportingMatrix) => ({ data, dataUpdatedAt: Date.UTC(2025, 8, 1), isLoading: false, isError: false, isFetching: false, error: null, refetch: vi.fn() });
function ready(data: AnalyticsOverview) {
  analyticsState.result = loaded(data);
}

describe("AnalyticsPage", () => {
  beforeEach(() => {
    __resetFocusTrapStackForTests();
    ready(overview());
    analyticsState.matrix = loaded(MATRIX);
    analyticsState.forecast = loaded({ period: "2025-08", regions: [], total: null, withoutTarget: 514 });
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

  it("keeps its title and the list that somebody is in while the figures come and go", () => {
    const { rerender } = renderWithProviders(<AnalyticsPage period="2025-08" />);
    const list = screen.getByRole("combobox", { name: "Jenis penerimaan" });
    list.focus();
    const states = [loaded(emptyOverview()), { data: undefined, isLoading: true, isError: false, error: null }, { data: undefined, isLoading: false, isError: true, error: new Error("boom") }, loaded(overview())];
    for (const state of states) {
      analyticsState.result = { refetch: vi.fn(), ...state };
      rerender(<AnalyticsPage period="2025-08" />);
      expect(screen.getByRole("heading", { level: 1, name: "Kinerja penerimaan daerah" })).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Jenis penerimaan" })).toBe(list);
      expect(list).toHaveFocus();
    }
  });

  it("describes missing figures as missing and labels the criterion of the figures shown", () => {
    // Until the new ranking has arrived, the old one keeps its own label.
    const { unmount } = renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics?rank=growth"] });
    expect(screen.queryByText(/menurut pertumbuhan pada rentang terpilih/)).not.toBeInTheDocument();
    unmount();
    const shown = analyticsState.result.data as AnalyticsOverview;
    ready({ ...shown, filters: { ...shown.filters, rankingCriterion: "growth" } });
    renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics?rank=growth"] });
    expect(screen.getByText("Belum lapor", { selector: "dd" })).toBeInTheDocument();
    const bali = within(screen.getByLabelText("Tabel perbandingan analitik")).getByRole("row", { name: /Bali/ });
    expect(bali).not.toHaveTextContent("Rp 0");
    expect(within(screen.getByRole("region", { name: "Tabel kelengkapan laporan" })).getByRole("row", { name: /Bali/ })).toHaveTextContent(/^Bali9090%$/);
    expect(screen.getByText(/menurut pertumbuhan pada rentang terpilih/)).toBeInTheDocument();
    expect(screen.getByText("+12,5%")).toBeInTheDocument();
  });

  it("loads the matrix of the same choice by itself, and shows the rest when that fails", () => {
    analyticsState.matrix = { data: undefined, isLoading: false, isError: true, isFetching: false, error: new Error("boom"), refetch: vi.fn() };
    renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics?types=pkb"] });
    expect(analyticsState.matrixParams).toEqual(analyticsState.params);
    expect(screen.getByRole("alert")).toHaveTextContent("Matriks pelaporan belum dapat dimuat");
    expect(screen.getByRole("heading", { name: "Kinerja penerimaan daerah" })).toBeInTheDocument();
  });

  it("puts the revenue type in the URL together with the other filters", () => {
    renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics?basis=net"] });
    fireEvent.change(screen.getByRole("combobox", { name: "Jenis penerimaan" }), { target: { value: "pkb" } });
    expect(analyticsState.params).toMatchObject({ revenueTypes: ["pkb"], amountBasis: "net" });
  });

  it("starts with the year so far and says what is missing", () => {
    const base = overview();
    ready({
      ...base, filters: { ...base.filters, from: "2025-01" },
      kpis: { ...base.kpis, nationalTotal: 12e9, reportingExpected: 9, reportingSubmitted: 1, reportsMissing: 7, reportsDelayed: 1, reportingCoverage: 11.11, unpublishedRegencies: 2 },
      targetVsActual: { ...base.targetVsActual, totalActual: 9e9, totalTarget: 10e9, variance: -1e9, achievementPercentage: 90 }
    });
    renderWithProviders(<AnalyticsPage period="2025-08" />);
    expect(analyticsState.params).toMatchObject({ from: "2025-01", to: "2025-08", period: "2025-08" });
    const card = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;
    expect(card("Setoran diterima (bruto)")).toHaveTextContent(/Rp\s12\sM2 wilayah memuat data yang belum dipublikasikan/);
    expect(card("Capaian target")).toHaveTextContent(/90%kurang Rp\s1\sM dari target/);
    expect(card("Laporan belum masuk")).toHaveTextContent("81 dari 9 sudah masuk (11,1%)");
    expect(card("Provinsi melapor")).toHaveTextContent("0/1");
    // Another end of the range is also the month that comparisons are about.
    fireEvent.change(screen.getByLabelText("Sampai"), { target: { value: "2025-06" } });
    expect(analyticsState.params).toMatchObject({ to: "2025-06", period: "2025-06" });
  });

  it("narrows to provinces chosen from a list behind a button", async () => {
    regions.current = [{ id: "prov-33", name: "Jawa Tengah" }, { id: "prov-35", name: "Jawa Timur" }];
    renderWithProviders(<AnalyticsPage period="2025-08" />);
    fireEvent.click(screen.getByRole("button", { name: "Provinsi: Semua provinsi" }));
    fireEvent.click(await screen.findByRole("option", { name: /Jawa Timur/ }));
    expect(analyticsState.params).toMatchObject({ provinceIds: ["prov-35"] });
    expect(screen.getByLabelText("Provinsi: Jawa Timur")).toBeInTheDocument();
  });

  it("compares with the period of choice and gives a reason where it cannot", () => {
    const base = overview();
    const region = (regionId: string, regionName: string, percentage: number | null) => ({ regionId, regionName, current: 120, previous: 100, percentage, reason: percentage === null ? ("previous_zero" as const) : null });
    ready({ ...base, comparison: { mode: "qoq", current: { from: "2025-07", to: "2025-08" }, previous: { from: "2025-04", to: "2025-05" }, total: { current: 240, previous: 200, percentage: null, reason: "different_regions", differing: 4 }, regions: [region("a", "Kota Naik", 20), region("b", "Kota Turun", -35), region("c", "Kota Nol", null)] } });
    renderWithProviders(<AnalyticsPage period="2025-08" />, { initialEntries: ["/analytics"] });
    expect(screen.getByText(/^Jul 2025 – Agu 2025 dibanding Apr 2025 – Mei 2025\./)).toBeInTheDocument();
    expect(screen.getByText("4 wilayah hanya melapor di salah satu periode")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Kenaikan terbesar" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Penurunan terbesar" })).toHaveTextContent("Kota Turun");
    expect(screen.queryByText("Kota Nol")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Bandingkan dengan" }), { target: { value: "mom" } });
    expect(analyticsState.params).toMatchObject({ comparison: "mom" });
  });

  it("explains unusual amounts in words and links to the map", () => {
    ready({ ...overview(), anomalies: [{ regionId: "a", regionName: "Kota Aneh", provinceName: "Bali", score: -5, direction: "low", amount: 0, usual: 2_000_000_000, usualLow: 1_800_000_000, usualHigh: 2_100_000_000, months: 11 }] });
    renderWithProviders(<AnalyticsPage period="2025-08" />);
    expect(screen.getByText(/jauh di bawah kebiasaan\. Dalam 11 bulan sebelumnya nilai tengahnya Rp\s2 M, umumnya Rp\s1,8 M sampai Rp\s2,1 M\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Kota Aneh" })).toHaveAttribute("href", "/map?period=2025-08&region=Kota+Aneh");
  });

  it("shows projections with their range and error, the weakest first, and why others have none", () => {
    const region = (regionName: string, projected: number | null, reason: RegionForecast["reason"] = null): RegionForecast => ({
      regionId: regionName, regionName, provinceId: null, provinceName: null, toDate: 50, target: 100, projected, low: projected, high: projected, usualShare: 50, years: [2023, 2024], error: 7.5, reason,
      achievement: projected === null ? null : { projected, low: projected - 10, high: projected + 5 }
    });
    analyticsState.forecast = loaded({ period: "2025-08", withoutTarget: 0, regions: [region("Kota Kuat", 104), region("Kota Lemah", 71), region("Kota Baru", null, "short_history")], total: { regions: 2, projected: 175, target: 200, achievementPercentage: 87.5 } });
    renderWithProviders(<AnalyticsPage period="2025-08" />);
    const table = within(screen.getByRole("region", { name: "Proyeksi per wilayah" }));
    expect(table.getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Kota Lemah", "Kota Kuat"]);
    expect(table.getByRole("row", { name: /Kota Lemah/ })).toHaveTextContent(/71%.*61% – 76%.*7,5%/);
    expect(screen.getByText("1 wilayah: belum ada dua tahun lengkap sebelumnya")).toBeInTheDocument();
    expect(screen.getByText("87,5%")).toBeInTheDocument();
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
