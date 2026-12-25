import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { formatCurrency, formatCurrencyCompact } from "../../../lib/format";
import { RegionTable, type RegionTableProps } from "../RegionTable";

import type { ChoroplethFeature } from "../../../types/geo";

function feature(regionId: string, name: string, value: number | undefined, classIndex: number): ChoroplethFeature {
  return {
    type: "Feature",
    id: regionId,
    geometry: null,
    properties: { regionId, code: regionId, name, reported: true, value, classIndex, classLabel: `Kelas ${classIndex + 1}`, centroid: [0, 0] }
  };
}

const features = [
  feature("r-bdg", "Kota Bandung", 3_400_000_000, 1),
  feature("r-sby", "Kota Surabaya", 16_840_000_000, 4),
  feature("r-dps", "Kota Denpasar", 950_000_000, 0)
];

const legend = [0, 1, 2, 3, 4].map((classIndex) => ({ classIndex, color: `#00000${classIndex}`, label: `Rentang ${classIndex + 1}` }));

function setup(overrides: Partial<RegionTableProps> = {}) {
  const onSelectRegion = vi.fn();
  const onRegionFocus = vi.fn();
  render(
    <RegionTable
      features={features}
      legend={legend}
      selectedRegionName={null}
      isPublic={false}
      onSelectRegion={onSelectRegion}
      onRegionFocus={onRegionFocus}
      provinceNames={{ "r-bdg": "Jawa Barat", "r-sby": "Jawa Timur" }}
      {...overrides}
    />
  );
  return { onSelectRegion, onRegionFocus };
}

const names = () => screen.getAllByTestId("region-row").map((row) => row.querySelector("td")?.firstChild?.textContent);

describe("RegionTable", () => {
  it("keeps regions without a report apart from low values and marks unpublished data", () => {
    const [bandung, surabaya] = features;
    setup({
      features: [
        { ...bandung, properties: { ...bandung.properties, reported: false, value: null, classIndex: null, classLabel: "Belum lapor" } },
        { ...surabaya, properties: { ...surabaya.properties, value: 0, isPublished: false } }
      ],
      legend: [...legend, { classIndex: null, color: "#cbd5e1", label: "Belum lapor" }]
    });
    const [first, second] = screen.getAllByTestId("region-row");
    expect(first).toHaveTextContent("Belum lapor");
    expect(first).not.toHaveTextContent("Rp");
    expect(second).toHaveTextContent("Rp 0");
    expect(second).toHaveTextContent("Belum dipublikasikan");
  });

  it("renders a captioned table with region, province, amount and class", () => {
    setup();
    const table = screen.getByRole("grid");
    expect(table.querySelector("caption")).toHaveClass("sr-only");
    expect(names()).toEqual(["Kota Bandung", "Kota Denpasar", "Kota Surabaya"]);
    const surabaya = screen.getAllByTestId("region-row")[2];
    expect(within(surabaya).getByText("Jawa Timur")).toBeInTheDocument();
    expect(within(surabaya).getByText(formatCurrencyCompact(16_840_000_000))).toHaveAttribute("title", formatCurrency(16_840_000_000));
    expect(within(surabaya).getByText("Kelas 5")).toBeInTheDocument();
    // Without a known province there is just the name.
    expect(screen.getAllByTestId("region-row")[1].querySelector("td")).toHaveTextContent(/^Kota Denpasar$/);
  });

  it("sorts by value and by name with aria-sort", async () => {
    const user = userEvent.setup();
    setup();
    const nameHeader = screen.getByRole("columnheader", { name: /Wilayah/ });
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");

    await user.click(screen.getByRole("button", { name: /Nilai/ }));
    expect(screen.getByRole("columnheader", { name: /Nilai/ })).toHaveAttribute("aria-sort", "descending");
    expect(names()).toEqual(["Kota Surabaya", "Kota Bandung", "Kota Denpasar"]);

    await user.click(screen.getByRole("button", { name: /Nilai/ }));
    expect(names()).toEqual(["Kota Denpasar", "Kota Bandung", "Kota Surabaya"]);

    await user.click(screen.getByRole("button", { name: /Wilayah/ }));
    await user.click(screen.getByRole("button", { name: /Wilayah/ }));
    expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    expect(names()).toEqual(["Kota Surabaya", "Kota Denpasar", "Kota Bandung"]);
  });

  it("filters by region or province name", async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByRole("searchbox", { name: "Cari wilayah" }), "jawa timur");
    expect(names()).toEqual(["Kota Surabaya"]);
    await user.clear(screen.getByRole("searchbox", { name: "Cari wilayah" }));
    await user.type(screen.getByRole("searchbox", { name: "Cari wilayah" }), "zzz");
    expect(screen.queryAllByTestId("region-row")).toHaveLength(0);
    expect(screen.getByText("Tidak ada wilayah yang cocok.")).toBeInTheDocument();
  });

  it("supports keyboard-only navigation and selection with a single tab stop", async () => {
    const user = userEvent.setup();
    const { onSelectRegion, onRegionFocus } = setup();
    const rows = screen.getAllByTestId("region-row");
    expect(rows.filter((row) => row.tabIndex === 0)).toHaveLength(1);

    rows[0].focus();
    expect(onRegionFocus).toHaveBeenLastCalledWith("Kota Bandung");
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByTestId("region-row")[1]).toHaveFocus();
    expect(onRegionFocus).toHaveBeenLastCalledWith("Kota Denpasar");
    await user.keyboard("{End}");
    expect(screen.getAllByTestId("region-row")[2]).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onSelectRegion).toHaveBeenLastCalledWith("Kota Surabaya");
    await user.keyboard("{Home}");
    expect(screen.getAllByTestId("region-row")[0]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getAllByTestId("region-row")[0]).toHaveFocus();
    await user.keyboard(" ");
    expect(onSelectRegion).toHaveBeenLastCalledWith("Kota Bandung");
    expect(screen.getAllByTestId("region-row").filter((row) => row.tabIndex === 0)).toEqual([screen.getAllByTestId("region-row")[0]]);
  });

  it("marks the selected region with aria-selected", () => {
    setup({ selectedRegionName: "Kota Denpasar" });
    const rows = screen.getAllByTestId("region-row");
    expect(rows[1]).toHaveAttribute("aria-selected", "true");
    expect(rows[0]).toHaveAttribute("aria-selected", "false");
  });

  it("hides amounts and value sorting in public mode", () => {
    setup({ isPublic: true });
    expect(screen.getAllByText("Data terbatas")).toHaveLength(3);
    expect(screen.queryByText(/Rp/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Nilai/ })).not.toBeInTheDocument();
  });
});
