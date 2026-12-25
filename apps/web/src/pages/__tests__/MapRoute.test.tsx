import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation, useSearchParams } from "react-router-dom";

import { ApiHttpError } from "../../api/client";
import { setAuthForTests } from "../../lib/auth";
import { classIndexFor, jenksBreaks } from "../../lib/classify";
import { formatCurrencyCompact } from "../../lib/format";
import { renderWithProviders } from "../../test/render";
import { MAP_PALETTE } from "../../lib/map-palette";
import { CLASSIFICATION_STORAGE_KEY, MapRoute } from "../MapRoute";

import { FIXTURE_BOUNDARIES, FIXTURE_REGIONS, makeChoropleth } from "./map-test-fixtures";

import type { ChoroplethResponse } from "../../types/geo";
import type { ReactNode } from "react";

const getChoropleth = vi.fn<(period: string, options?: { publicMode?: boolean; revenueTypes?: string[]; level?: 1 | 2; parent?: string; comparison?: string }) => Promise<ChoroplethResponse>>();

const getBoundaries = vi.fn<() => Promise<Record<string, GeoJSON.Geometry>>>();

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return {
    ...actual,
    apiClient: { ...actual.apiClient, getChoropleth: (period: string, options?: { publicMode?: boolean }) => getChoropleth(period, options), getBoundaries: () => getBoundaries() }
  };
});


vi.mock("../../hooks/useAnalytics", () => ({
  useMonthOverview: () => ({ data: undefined, isError: false, isPlaceholderData: false, refetch: vi.fn() })
}));

vi.mock("../../hooks/useRevenueTypes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/useRevenueTypes")>()),
  useRevenueTypes: () => ({ data: [{ code: "setoran", name: "Setoran" }, { code: "pkb", name: "PKB" }] })
}));

vi.mock("../../hooks/useMapPanels", () => ({
  useWatchlist: () => ({ data: [], isError: false, refetch: vi.fn() }),
  useLeague: () => ({ data: [], isError: false, refetch: vi.fn() })
}));

vi.mock("../../hooks/useRegions", () => ({
  useRegions: (params: { level?: string }) => ({
    data:
      params.level === "province"
        ? [{ id: "prov-35", code: "35", name: "Jawa Timur", level: "province" }]
        : [{ id: "city-surabaya", code: "3578", name: "Kota Surabaya", level: "regency", parentId: "prov-35" }],
    isError: false
  })
}));

vi.mock("../../components/dashboard/SavedViewsMenu", () => ({ SavedViewsMenu: () => null }));
vi.mock("../../components/dashboard/AlertBanner", () => ({ AlertBanner: () => null }));

vi.mock("react-leaflet", () => ({
  MapContainer: ({ children }: { children: ReactNode }) => <div data-testid="leaflet-map">{children}</div>,
  TileLayer: ({ url }: { url: string }) => <div data-testid="tile-layer" data-url={url} />,
  GeoJSON: ({
    data,
    style
  }: {
    data: ChoroplethResponse;
    style: (feature: ChoroplethResponse["features"][number]) => { fillColor: string; weight: number };
  }) => (
    <ul data-testid="geojson">
      {data.features.map((feature) => {
        const computed = style(feature);
        return (
          <li
            key={feature.id}
            data-testid="polygon"
            data-name={feature.properties.name}
            data-fill={computed.fillColor}
            data-weight={String(computed.weight)}
          />
        );
      })}
    </ul>
  ),
  CircleMarker: () => <i data-testid="flag" />,
  ZoomControl: () => null,
  useMapEvents: () => undefined,
  useMap: () => ({
    fitBounds: vi.fn(),
    invalidateSize: vi.fn(),
    getContainer: () => document.createElement("div")
  })
}));

const onRetry = vi.fn();

function Harness({ isPublic = false, periodsStatus = "success" as const }: { isPublic?: boolean; periodsStatus?: "pending" | "error" | "success" }) {
  const [params] = useSearchParams();
  const location = useLocation();
  return (
    <>
      <select aria-label="Pilih periode">
        <option value="2025-08">Agustus 2025</option>
      </select>
      <MapRoute period="2025-08" isPublic={isPublic} periodsStatus={periodsStatus} selectedRegionName={params.get("region")} onRetry={onRetry} />
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
    </>
  );
}

function renderRoute({ url = "/map?period=2025-08", ...props }: { isPublic?: boolean; url?: string } = {}) {
  return renderWithProviders(<Harness {...props} />, { initialEntries: [url] });
}

/** Exact-text lookup that is immune to the NBSP Intl puts after "Rp". */
const legendLabel = (label: string) => screen.queryAllByText((_, element) => element?.tagName === "SPAN" && element.textContent === label);
const fills = () => screen.getAllByTestId("polygon").map((polygon) => polygon.getAttribute("data-fill"));
const fetchSpy = vi.fn();

describe("MapRoute", () => {
  beforeEach(() => {
    setAuthForTests("viewer");
    getChoropleth.mockReset();
    getBoundaries.mockReset().mockResolvedValue(FIXTURE_BOUNDARIES);
    onRetry.mockReset();
    fetchSpy.mockReset();
    vi.stubGlobal("fetch", fetchSpy);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  describe("states (C.2 a–c)", () => {
    it("shows the loading overlay without the info/legend HUDs", async () => {
      getChoropleth.mockReturnValue(new Promise(() => undefined));
      renderRoute();
      expect(await screen.findByText("Memuat Peta Spasial...")).toBeInTheDocument();
      expect(screen.queryByText("Wilayah dipilih")).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Legenda" })).not.toBeInTheDocument();
      expect(screen.queryByTestId("leaflet-map")).not.toBeInTheDocument();
    });

    it("shows the error overlay without HUDs and retries", async () => {
      getChoropleth.mockRejectedValue(new Error("boom"));
      const user = userEvent.setup();
      renderRoute();
      expect(await screen.findByText("Terjadi Kendala Memuat Lapisan Peta")).toBeInTheDocument();
      expect(screen.queryByText("Wilayah dipilih")).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Legenda" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Muat Ulang Data Peta" }));
      expect(onRetry).toHaveBeenCalled();
    });

    it("offers next actions on the empty overlay; upload only for operator+", async () => {
      getChoropleth.mockResolvedValue(makeChoropleth({ empty: true }));
      const user = userEvent.setup();
      const { unmount } = renderRoute();
      const empty = await screen.findByTestId("map-empty");
      expect(screen.queryByText("Wilayah dipilih")).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Legenda" })).not.toBeInTheDocument();
      expect(within(empty).queryByRole("button", { name: "Unggah data" })).not.toBeInTheDocument();
      await user.click(within(empty).getByRole("button", { name: "Pilih periode lain" }));
      expect(screen.getByRole("combobox", { name: "Pilih periode" })).toHaveFocus();
      unmount();

      setAuthForTests("operator");
      renderRoute();
      const operatorEmpty = await screen.findByTestId("map-empty");
      await user.click(within(operatorEmpty).getByRole("button", { name: "Unggah data" }));
      expect(screen.getByTestId("location")).toHaveTextContent("/uploads?period=2025-08");
    });

    it("keeps totals and flags a failed background refetch", async () => {
      getChoropleth.mockResolvedValueOnce(makeChoropleth());
      const { queryClient } = renderRoute();
      expect(await screen.findByTestId("leaflet-map")).toBeInTheDocument();
      const grossBefore = screen.getByTestId("kpi-gross").textContent;
      expect(screen.queryByTestId("map-stale-banner")).not.toBeInTheDocument();

      getChoropleth.mockRejectedValueOnce(new Error("refetch failed"));
      await act(async () => {
        await queryClient.refetchQueries({ queryKey: ["choropleth"] });
      });

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Pembaruan gagal; menampilkan data sebelumnya");
      expect(screen.getByTestId("kpi-gross")).toHaveTextContent(grossBefore ?? "");
      expect(screen.getByTestId("kpi-gross").closest("[title]")?.getAttribute("title")).toMatch(/^Data terakhir berhasil dimuat: /);
      // The map and its HUDs stay up with the previous data.
      expect(screen.getByTestId("leaflet-map")).toBeInTheDocument();
      expect(screen.getByText("Wilayah dipilih")).toBeInTheDocument();
    });
  });

  it("filters by revenue type, keeps the choice in the URL and offers a way back when nothing matches", async () => {
    getChoropleth.mockImplementation(async (_period, options) => makeChoropleth({ empty: Boolean(options?.revenueTypes?.length) }));
    const user = userEvent.setup();
    renderRoute();
    await screen.findByTestId("leaflet-map");
    await user.selectOptions(screen.getByRole("combobox", { name: "Jenis penerimaan" }), "PKB");
    expect(screen.getByTestId("location")).toHaveTextContent("jenis=pkb");
    expect(getChoropleth).toHaveBeenLastCalledWith("2025-08", expect.objectContaining({ revenueTypes: ["pkb"] }));
    const empty = await screen.findByTestId("map-empty");
    expect(empty).toHaveTextContent("jenis penerimaan ini");
    await user.click(within(empty).getByRole("button", { name: "Tampilkan semua jenis" }));
    expect(await screen.findByTestId("leaflet-map")).toBeInTheDocument();
    expect(screen.getByTestId("location")).not.toHaveTextContent("jenis");
  });

  it("draws regions without a report outside the class colours, also with Jenks", async () => {
    const collection = makeChoropleth();
    const [first, ...others] = collection.features;
    getChoropleth.mockResolvedValue({
      ...collection,
      features: [{ ...first, properties: { ...first.properties, reported: false, classIndex: null, classLabel: "Belum lapor", value: null, shareAmount: null, netAmount: null } }, ...others]
    });
    const user = userEvent.setup();
    renderRoute();
    await screen.findByTestId("leaflet-map");
    for (const method of ["Kuantil", "Jenks"]) {
      await user.click(screen.getByRole("radio", { name: method }));
      expect(MAP_PALETTE).not.toContain(fills()[0]);
      expect(legendLabel("Belum lapor")).toHaveLength(1);
    }
  });

  describe("Jenks + table (C.3)", () => {
    it("reclassifies polygons and legend locally when Jenks is chosen", async () => {
      getChoropleth.mockResolvedValue(makeChoropleth());
      const user = userEvent.setup();
      renderRoute();
      await screen.findByTestId("leaflet-map");

      const quantileFills = FIXTURE_REGIONS.map((region) => MAP_PALETTE[region.quantileClass]);
      expect(fills()).toEqual(quantileFills);
      expect(screen.getByTestId("map-classification-badge")).toHaveTextContent("Klasifikasi Kuantil");
      expect(legendLabel(`${formatCurrencyCompact(1_000_000_000)} – ${formatCurrencyCompact(1_500_000_000)}`)).toHaveLength(1);
      const callsBefore = getChoropleth.mock.calls.length;
      const requestsBefore = fetchSpy.mock.calls.length;

      await user.click(screen.getByRole("radio", { name: "Jenks" }));

      const values = FIXTURE_REGIONS.map((region) => region.value);
      const breaks = jenksBreaks(values, MAP_PALETTE.length);
      const jenksFills = values.map((value) => MAP_PALETTE[classIndexFor(value, breaks)]);
      expect(jenksFills).not.toEqual(quantileFills);
      expect(fills()).toEqual(jenksFills);
      expect(screen.getByTestId("map-classification-badge")).toHaveTextContent("Klasifikasi Jenks");
      expect(screen.getByRole("radio", { name: "Jenks" })).toHaveAttribute("aria-checked", "true");
      expect(legendLabel(`${formatCurrencyCompact(1_000_000_000)} – ${formatCurrencyCompact(1_500_000_000)}`)).toHaveLength(0);
      expect(legendLabel(`${formatCurrencyCompact(breaks[3])} – ${formatCurrencyCompact(breaks[4])}`)).toHaveLength(1);
      expect(window.localStorage.getItem(CLASSIFICATION_STORAGE_KEY)).toBe("jenks");

      // No network: neither another choropleth request nor any fetch.
      expect(getChoropleth.mock.calls.length).toBe(callsBefore);
      expect(fetchSpy.mock.calls.length).toBe(requestsBefore);

      await user.click(screen.getByRole("radio", { name: "Kuantil" }));
      expect(fills()).toEqual(quantileFills);
    });

    it("restores the persisted classification and disables Jenks for the public role", async () => {
      window.localStorage.setItem(CLASSIFICATION_STORAGE_KEY, "jenks");
      getChoropleth.mockResolvedValue(makeChoropleth());
      const { unmount } = renderRoute();
      await screen.findByTestId("leaflet-map");
      expect(screen.getByTestId("map-classification-badge")).toHaveTextContent("Klasifikasi Jenks");
      unmount();

      getChoropleth.mockResolvedValue(makeChoropleth({ publicMode: true }));
      renderRoute({ isPublic: true });
      await screen.findByTestId("leaflet-map");
      expect(screen.getByTestId("map-classification-badge")).toHaveTextContent("Klasifikasi Kuantil");
      expect(screen.getByRole("radio", { name: "Jenks" })).toBeDisabled();
      expect(fills()).toEqual(FIXTURE_REGIONS.map((region) => MAP_PALETTE[region.quantileClass]));
    });

    it("selects the same region from the table (keyboard only) as from the map", async () => {
      getChoropleth.mockResolvedValue(makeChoropleth());
      const user = userEvent.setup();
      renderRoute();
      await screen.findByTestId("leaflet-map");

      screen.getByRole("radio", { name: "Peta" }).focus();
      await user.keyboard("{ArrowRight}");
      expect(screen.getByRole("radio", { name: "Tabel" })).toHaveAttribute("aria-checked", "true");
      expect(screen.queryByTestId("leaflet-map")).not.toBeInTheDocument();
      const table = await screen.findByTestId("region-table");
      expect(within(table).getAllByTestId("region-row")).toHaveLength(FIXTURE_REGIONS.length);
      expect(within(table).getByText("Jawa Timur")).toBeInTheDocument();

      await user.tab(); // the level: provinces or kabupaten/kota
      expect(screen.getByRole("radio", { name: "Kabupaten/Kota" })).toHaveFocus();
      await user.tab();
      expect(screen.getByLabelText("Bandingkan dengan")).toHaveFocus();
      await user.tab();
      expect(screen.getByLabelText("Jenis penerimaan")).toHaveFocus();
      await user.tab();
      expect(screen.getByRole("searchbox", { name: "Cari wilayah" })).toHaveFocus();
      await user.tab(); // skip the "Wilayah" sort button
      await user.tab(); // skip the "Nilai" sort button
      await user.tab();
      expect(within(table).getAllByTestId("region-row")[0]).toHaveFocus();
      await user.keyboard("{End}{Enter}");
      // Default sort is by name ascending: the last row is "Kota Surabaya".
      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("region=Kota+Surabaya"));
      const surabayaRow = within(table)
        .getAllByTestId("region-row")
        .find((row) => row.textContent?.includes("Kota Surabaya"));
      expect(surabayaRow).toHaveAttribute("aria-selected", "true");

      await user.click(screen.getByRole("radio", { name: "Peta" }));
      const selected = screen.getAllByTestId("polygon").find((polygon) => polygon.getAttribute("data-weight") === "3");
      expect(selected).toHaveAttribute("data-name", "Kota Surabaya");
      expect(screen.getByRole("button", { name: "Kota Surabaya" })).toHaveAttribute("aria-pressed", "true");
    });
  });

  describe("drill-down and comparison", () => {
    const provinces = (): ChoroplethResponse => {
      const base = makeChoropleth();
      const [first] = base.features;
      return {
        ...base,
        features: [{ ...first, id: "prov-35", properties: { ...first.properties, regionId: "prov-35", name: "Jawa Timur", reportedRegencies: 30, expectedRegencies: 38, comparison: { current: 5, previous: 4, percentage: null, reason: "different_regions", differing: 3 } } }],
        metadata: { ...base.metadata, level: 1, comparison: { mode: "mom", current: { from: "2025-08", to: "2025-08" }, previous: { from: "2025-07", to: "2025-07" }, total: { current: 5, previous: 4, percentage: 25, reason: null } } }
      };
    };
    const inside = (): ChoroplethResponse => {
      const base = makeChoropleth();
      const anomaly = { score: 8, direction: "high" as const, amount: 9_000_000, usual: 1_000_000, usualLow: 900_000, usualHigh: 1_100_000, months: 12 };
      return { ...base, features: base.features.map((feature, index) => (index === 0 ? { ...feature, properties: { ...feature.properties, anomaly } } : feature)), metadata: { ...base.metadata, parent: { id: "prov-35", name: "Jawa Timur" } } };
    };
    const location = () => screen.getByTestId("location").textContent;

    it("opens a province from the table and goes back by the breadcrumb", async () => {
      getChoropleth.mockImplementation((_period, options) => Promise.resolve(options?.parent ? inside() : options?.level === 1 ? provinces() : makeChoropleth()));
      const user = userEvent.setup();
      renderRoute({ url: "/map?period=2025-08&level=1&view=tabel&cmp=mom" });
      const table = within(await screen.findByTestId("region-table"));
      expect(table.getByRole("columnheader", { name: /MoM/ })).toBeInTheDocument();
      expect(table.getByText("30/38")).toBeInTheDocument();
      expect(table.getByText("(3 wilayah hanya melapor di salah satu periode)")).toBeInTheDocument();
      await user.click(table.getByText("Jawa Timur"));
      expect(location()).toBe("/map?period=2025-08&view=tabel&cmp=mom&parent=prov-35");
      expect(getChoropleth).toHaveBeenLastCalledWith("2025-08", expect.objectContaining({ parent: "prov-35", level: 2, comparison: "mom" }));
      const trail = within(await screen.findByRole("navigation", { name: "Wilayah pada peta" }));
      expect(await trail.findByText("Jawa Timur")).toHaveAttribute("aria-current", "location");
      // The flag says in words what is odd.
      expect(await screen.findByText(/jauh di atas kebiasaan\. Dalam 12 bulan sebelumnya nilai tengahnya/)).toBeInTheDocument();

      await user.click(within(screen.getByTestId("region-table")).getByText("Kota Denpasar"));
      expect(location()).toContain("region=Kota+Denpasar");
      await user.click(trail.getByRole("button", { name: "Jawa Timur" }));
      expect(location()).not.toContain("region=");
      await user.click(trail.getByRole("button", { name: "Indonesia" }));
      expect(location()).toBe("/map?period=2025-08&view=tabel&cmp=mom&level=1");
    });

    it("keeps old links to a region working", async () => {
      getChoropleth.mockResolvedValue(makeChoropleth());
      renderRoute({ url: "/map?period=2025-08&region=Kota%20Surabaya" });
      await screen.findByTestId("geojson");
      expect(getChoropleth).toHaveBeenCalledWith("2025-08", expect.objectContaining({ level: 2, parent: undefined }));
      expect(location()).toContain("region=Kota%20Surabaya");
    });

    it("leaves a province that cannot be opened", async () => {
      getChoropleth.mockImplementation((_period, options) => (options?.parent ? Promise.reject(new ApiHttpError(404, "Provinsi tidak ditemukan")) : Promise.resolve(makeChoropleth())));
      renderRoute({ url: "/map?period=2025-08&parent=prov-99" });
      await screen.findByTestId("geojson");
      expect(location()).toBe("/map?period=2025-08");
    });

    it("asks for no comparison in public mode", async () => {
      getChoropleth.mockResolvedValue(makeChoropleth({ publicMode: true }));
      renderRoute({ isPublic: true });
      await screen.findByTestId("geojson");
      expect(getChoropleth).toHaveBeenCalledWith("2025-08", expect.objectContaining({ comparison: undefined }));
      expect(screen.queryByLabelText("Bandingkan dengan")).not.toBeInTheDocument();
    });
  });
});
