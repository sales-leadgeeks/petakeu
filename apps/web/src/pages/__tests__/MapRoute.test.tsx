import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation, useSearchParams } from "react-router-dom";

import { classIndexFor, jenksBreaks } from "../../lib/classify";
import { formatCurrency } from "../../lib/format";
import { renderWithProviders } from "../../test/render";
import { CLASSIFICATION_STORAGE_KEY, MAP_PALETTE, MapRoute } from "../MapRoute";

import { FIXTURE_REGIONS, makeChoropleth } from "./map-test-fixtures";

import type { ChoroplethResponse } from "../../types/geo";
import type { ReactNode } from "react";

const getChoropleth = vi.fn<(period: string, options?: { publicMode?: boolean; revenueTypes?: string[] }) => Promise<ChoroplethResponse>>();
let authRole: "public" | "viewer" | "operator" | "admin" = "viewer";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return {
    ...actual,
    apiClient: { ...actual.apiClient, getChoropleth: (period: string, options?: { publicMode?: boolean }) => getChoropleth(period, options) }
  };
});

vi.mock("../../lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/auth")>();
  return { ...actual, useAdminAccess: () => ({ role: authRole, isAdmin: authRole === "admin" }) };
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

function renderRoute(props: { isPublic?: boolean } = {}) {
  return renderWithProviders(<Harness {...props} />, { initialEntries: ["/map?period=2025-08"] });
}

/** Exact-text lookup that is immune to the NBSP Intl puts after "Rp". */
const legendLabel = (label: string) => screen.queryAllByText((_, element) => element?.tagName === "SPAN" && element.textContent === label);
const fills = () => screen.getAllByTestId("polygon").map((polygon) => polygon.getAttribute("data-fill"));
const fetchSpy = vi.fn();

describe("MapRoute", () => {
  beforeEach(() => {
    authRole = "viewer";
    getChoropleth.mockReset();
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
      expect(screen.queryByText("Wilayah Dipilih")).not.toBeInTheDocument();
      expect(screen.queryByText("Skala Kuantil Pendapatan")).not.toBeInTheDocument();
      expect(screen.queryByTestId("leaflet-map")).not.toBeInTheDocument();
    });

    it("shows the error overlay without HUDs and retries", async () => {
      getChoropleth.mockRejectedValue(new Error("boom"));
      const user = userEvent.setup();
      renderRoute();
      expect(await screen.findByText("Terjadi Kendala Memuat Lapisan Peta")).toBeInTheDocument();
      expect(screen.queryByText("Wilayah Dipilih")).not.toBeInTheDocument();
      expect(screen.queryByText("Skala Kuantil Pendapatan")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Muat Ulang Data Peta" }));
      expect(onRetry).toHaveBeenCalled();
    });

    it("offers next actions on the empty overlay; upload only for operator+", async () => {
      getChoropleth.mockResolvedValue(makeChoropleth({ empty: true }));
      const user = userEvent.setup();
      const { unmount } = renderRoute();
      const empty = await screen.findByTestId("map-empty");
      expect(screen.queryByText("Wilayah Dipilih")).not.toBeInTheDocument();
      expect(screen.queryByText("Skala Kuantil Pendapatan")).not.toBeInTheDocument();
      expect(within(empty).queryByRole("button", { name: "Unggah data" })).not.toBeInTheDocument();
      await user.click(within(empty).getByRole("button", { name: "Pilih periode lain" }));
      expect(screen.getByRole("combobox", { name: "Pilih periode" })).toHaveFocus();
      unmount();

      authRole = "operator";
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
      expect(screen.getByText("Wilayah Dipilih")).toBeInTheDocument();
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
      expect(legendLabel(`${formatCurrency(1_000_000_000)} - ${formatCurrency(1_500_000_000)}`)).toHaveLength(1);
      const callsBefore = getChoropleth.mock.calls.length;

      await user.click(screen.getByRole("radio", { name: "Jenks" }));

      const values = FIXTURE_REGIONS.map((region) => region.value);
      const breaks = jenksBreaks(values, MAP_PALETTE.length);
      const jenksFills = values.map((value) => MAP_PALETTE[classIndexFor(value, breaks)]);
      expect(jenksFills).not.toEqual(quantileFills);
      expect(fills()).toEqual(jenksFills);
      expect(screen.getByTestId("map-classification-badge")).toHaveTextContent("Klasifikasi Jenks");
      expect(screen.getByRole("radio", { name: "Jenks" })).toHaveAttribute("aria-checked", "true");
      expect(legendLabel(`${formatCurrency(1_000_000_000)} - ${formatCurrency(1_500_000_000)}`)).toHaveLength(0);
      expect(legendLabel(`${formatCurrency(breaks[3])} - ${formatCurrency(breaks[4])}`)).toHaveLength(1);
      expect(window.localStorage.getItem(CLASSIFICATION_STORAGE_KEY)).toBe("jenks");

      // No network: neither another choropleth request nor any fetch.
      expect(getChoropleth.mock.calls.length).toBe(callsBefore);
      expect(fetchSpy).not.toHaveBeenCalled();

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
      expect(screen.getByRole("button", { name: "Kota Surabaya" })).toHaveClass("bg-brand-primary");
    });
  });
});
