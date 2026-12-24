import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation } from "react-router-dom";

import { DEFAULT_DARK_TILES, DEFAULT_LIGHT_TILES } from "../../lib/map-tiles";
import { renderWithProviders } from "../../test/render";
import { emptyOverview, regionMetric } from "../../test/revenue-fixtures";
import { MapPage, type MapStatus } from "../MapPage";
import { MAP_PALETTE } from "../MapRoute";

import { QUANTILE_RANGES, makeChoropleth } from "./map-test-fixtures";

import type { ComponentProps, ReactNode } from "react";
import type { AnalyticsOverview } from "../../types/analytics";

vi.mock("../../lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/auth")>();
  return { ...actual, useAdminAccess: () => ({ role: "viewer", isAdmin: false }) };
});

const overview = vi.hoisted(() => ({ current: undefined as AnalyticsOverview | undefined }));
vi.mock("../../hooks/useAnalytics", () => ({
  useMonthOverview: () => ({ data: overview.current, isError: false, isPlaceholderData: false, refetch: vi.fn() })
}));

vi.mock("../../hooks/useRevenueTypes", () => ({ useRevenueTypes: () => ({ data: [] }) }));

vi.mock("../../hooks/useMapPanels", () => ({
  useWatchlist: () => ({ data: [], isError: false, refetch: vi.fn() }),
  useLeague: () => ({
    data: [{ regionId: "city-surabaya", regionName: "Kota Surabaya", rank: 1, tier: "gold", score: 91, badges: [] }],
    isError: false,
    refetch: vi.fn()
  })
}));

vi.mock("../../hooks/useRegions", () => ({
  useRegions: () => ({ data: [], isError: false })
}));

vi.mock("../../components/dashboard/SavedViewsMenu", () => ({ SavedViewsMenu: () => null }));
vi.mock("../../components/dashboard/AlertBanner", () => ({ AlertBanner: () => null }));

vi.mock("react-leaflet", () => ({
  MapContainer: ({ children }: { children: ReactNode }) => <div data-testid="leaflet-map">{children}</div>,
  TileLayer: ({ url, attribution }: { url: string; attribution: string }) => (
    <div data-testid="tile-layer" data-url={url} data-attribution={attribution} />
  ),
  GeoJSON: () => <div data-testid="geojson" />,
  useMap: () => ({ fitBounds: vi.fn(), invalidateSize: vi.fn(), getContainer: () => document.createElement("div") })
}));

const legend = QUANTILE_RANGES.map((range, classIndex) => ({
  classIndex,
  color: MAP_PALETTE[classIndex],
  label: range.label,
  range: [range.min, range.max] as [number, number]
}));

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderPage(overrides: Partial<ComponentProps<typeof MapPage>> = {}) {
  const status: MapStatus = overrides.status ?? "success";
  return renderWithProviders(
    <>
      <MapPage
        period="2025-08"
        isPublic={false}
        status={status}
        featureCollection={status === "success" ? makeChoropleth() : null}
        dataUpdatedAt={Date.UTC(2025, 7, 31, 3, 0)}
        legend={legend}
        legendHighlight={null}
        selectedRegionName={null}
        onHoverLegend={vi.fn()}
        onRetry={vi.fn()}
        onClassificationChange={vi.fn()}
        {...overrides}
      />
      <LocationProbe />
    </>,
    { initialEntries: ["/map?period=2025-08"] }
  );
}

const iconOnlyButtons = () => screen.getAllByRole("button").filter((button) => (button.textContent ?? "").trim() === "");

describe("MapPage", () => {
  beforeEach(() => {
    const base = emptyOverview();
    overview.current = {
      ...base,
      yearToDate: { ...base.yearToDate, achievementPercentage: 90 },
      yoyComparison: { ...base.yoyComparison, growthPercentage: 12.5 },
      targetVsActual: {
        ...base.targetVsActual,
        achievementPercentage: 81.5,
        regions: [
          regionMetric({ regionId: "city-surabaya", regionName: "Kota Surabaya", grossAmount: 90, target: null, achievementPercentage: null }),
          regionMetric({ regionId: "city-denpasar", regionName: "Kota Denpasar", grossAmount: null, actual: null })
        ]
      }
    };
  });

  describe("figures", () => {
    it("shows the server's totals with the effective share, not a fixed 15%", () => {
      renderPage();
      expect(screen.getByTestId("kpi-gross")).toHaveTextContent("Rp 1,5 T");
      expect(screen.getByTestId("kpi-cut")).toHaveTextContent("Rp 151 M");
      expect(screen.getByTestId("kpi-net").parentElement).toHaveTextContent("90%");
      expect(screen.getByTestId("kpi-cut").parentElement).toHaveTextContent("10%");
      expect(screen.getByTestId("kpi-regions")).toHaveTextContent("6/514");
      expect(screen.getByTestId("unpublished-count")).toHaveTextContent("2");
      expect(screen.getByTestId("gauge-value")).toHaveTextContent("81,5%");
      expect(screen.getByRole("heading", { name: "Capaian target tahun berjalan" })).toBeInTheDocument();
    });

    it("ranks reporting regions only, also when no target is set", () => {
      renderPage();
      const table = within(screen.getByLabelText("Tabel peringkat realisasi terhadap target"));
      expect(table.getByRole("rowheader", { name: "Kota Surabaya" })).toBeInTheDocument();
      expect(table.queryByText("Kota Denpasar")).not.toBeInTheDocument();
    });

    it("never shows rupiah or internal panels to the public", () => {
      renderPage({ isPublic: true, featureCollection: makeChoropleth({ publicMode: true }) });
      expect(screen.getByTestId("kpi-gross")).toHaveTextContent("Data terbatas");
      expect(screen.getByTestId("kpi-regions")).toHaveTextContent("6/514");
      expect(screen.queryByTestId("unpublished-count")).not.toBeInTheDocument();
      expect(screen.queryByText(/Capaian/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Rp\s?\d/)).not.toBeInTheDocument();
    });
  });

  const clearDark = () => {
    if (document.documentElement.classList.contains("dark")) document.documentElement.classList.remove("dark");
  };
  beforeEach(clearDark);
  afterEach(clearDark);

  describe("copy (C.2 d–e)", () => {
    it("labels the reports button honestly and keeps its navigation", async () => {
      const user = userEvent.setup();
      renderPage();
      const button = screen.getByRole("button", { name: "Buka halaman laporan untuk periode ini" });
      expect(button).toHaveTextContent("Buat Laporan");
      expect(screen.queryByText("Ekspor Laporan")).not.toBeInTheDocument();
      await user.click(button);
      expect(screen.getByTestId("location")).toHaveTextContent("/reports?period=2025-08");
    });

    it("uses Indonesian map, table and league copy", () => {
      renderPage({ classification: "jenks" });
      expect(screen.getByRole("heading", { name: "Peta Panas Realisasi Spasial" })).toBeInTheDocument();
      expect(screen.getByTestId("map-classification-badge")).toHaveTextContent("Klasifikasi Jenks");
      expect(screen.queryByText(/Heatmap|PostGIS|QUANTILES|\(IDR\)/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Target \(Rp\)/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Realisasi \(Rp\)/ })).toBeInTheDocument();
      expect(screen.getByText("1 Emas")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Tutup legenda" })).toBeInTheDocument();
      const yoy = screen.getByTestId("kpi-yoy");
      expect(yoy).toHaveAttribute("title", "Tahun ke tahun");
      expect(yoy.getAttribute("aria-label")).toMatch(/^Pertumbuhan tahun ke tahun /);
    });

    it("does not mount the info/legend HUDs while not in the success state", () => {
      renderPage({ status: "loading" });
      expect(screen.queryByText("Wilayah Dipilih")).not.toBeInTheDocument();
      expect(screen.queryByText("Skala Kuantil Pendapatan")).not.toBeInTheDocument();
    });
  });

  describe("mobile + touch + dark tiles (C.4)", () => {
    it("lifts the map card above the KPIs below lg and uses a 2×2 KPI grid", () => {
      renderPage();
      const mapCard = screen.getByTestId("map-card");
      expect(mapCard).toHaveClass("order-first", "lg:order-none");
      expect(screen.getByTestId("kpi-grid")).toHaveClass("grid-cols-2", "lg:grid-cols-4");
      // The map card is a flex item of the same column as the KPI grid (display: contents in between).
      const layout = screen.getByTestId("map-layout");
      expect(layout).toHaveClass("flex", "flex-col");
      expect(layout.contains(screen.getByTestId("kpi-grid"))).toBe(true);
      expect(mapCard.parentElement).toHaveClass("contents");
      expect(mapCard.parentElement?.parentElement).toHaveClass("contents");
      expect(mapCard.parentElement?.parentElement?.parentElement).toBe(layout);
    });

    it("gives every icon-only button in MapPage/LegendCard/InfoCard a 44px hit area", () => {
      renderPage();
      const buttons = iconOnlyButtons();
      // The arrow buttons on the KPI cards are gone: they never did anything.
      expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(expect.arrayContaining(["Tutup legenda", "Tutup rincian"]));
      for (const button of buttons) {
        const big = button.classList.contains("h-11") && button.classList.contains("w-11");
        const minBig = button.classList.contains("min-h-11") && button.classList.contains("min-w-11");
        expect(big || minBig, `${button.getAttribute("aria-label")} is under 44px`).toBe(true);
      }
    });

    it("switches the tile layer when the dark class toggles on <html>", async () => {
      renderPage();
      expect(screen.getByTestId("tile-layer")).toHaveAttribute("data-url", DEFAULT_LIGHT_TILES.url);
      await act(async () => {
        document.documentElement.classList.add("dark");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.getByTestId("tile-layer")).toHaveAttribute("data-url", DEFAULT_DARK_TILES.url);
      expect(screen.getByTestId("tile-layer").getAttribute("data-attribution")).toContain("CARTO");
      await act(async () => {
        document.documentElement.classList.remove("dark");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.getByTestId("tile-layer")).toHaveAttribute("data-url", DEFAULT_LIGHT_TILES.url);
    });
  });

  describe("table view (C.3)", () => {
    it("renders the region table in place of the canvas", async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole("radio", { name: "Tabel" }));
      const canvas = screen.getByTestId("map-canvas");
      expect(within(canvas).queryByTestId("leaflet-map")).not.toBeInTheDocument();
      expect(within(canvas).getByTestId("region-table")).toBeInTheDocument();
      expect(within(canvas).queryByText("Skala Kuantil Pendapatan")).not.toBeInTheDocument();
    });
  });
});
