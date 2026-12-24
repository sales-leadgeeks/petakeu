import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MonthlyTrendChart } from "../MonthlyTrendChart";
import { TargetVarianceChart } from "../TargetVarianceChart";
import { regionMetric } from "../../../test/revenue-fixtures";

const REGIONS = [
  regionMetric({ regionId: "r1", regionName: "Kota A" }),
  regionMetric({ regionId: "r2", regionName: "Kota B", grossAmount: null, targetedGross: null, actual: null, achievementPercentage: null }),
  regionMetric({ regionId: "r3", regionName: "Kota Tanpa Target", target: null })
];

function expectAccessibleTable(caption: RegExp) {
  const table = screen.getByRole("table", { name: caption });
  expect(table.querySelector("caption")).not.toBeNull();
  expect(within(table).getAllByRole("columnheader").length).toBeGreaterThan(1);
  expect(within(table).getAllByRole("rowheader").length).toBeGreaterThan(0);
  return table;
}

describe("chart table toggle", () => {
  it("MonthlyTrendChart switches to a captioned table and back", () => {
    render(<MonthlyTrendChart data={[{ period: "2025-08", actual: 1_000_000, target: 2_000_000, targetedGross: 1_000_000, variance: -1_000_000, reportedRegencies: 3 }]} />);
    const showTable = screen.getByRole("button", { name: "Tampilkan tabel" });
    const showChart = screen.getByRole("button", { name: "Grafik" });
    expect(showTable).toHaveAttribute("aria-pressed", "false");
    expect(showChart).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(showTable);
    expect(showTable).toHaveAttribute("aria-pressed", "true");
    expectAccessibleTable(/tren realisasi/i);

    fireEvent.click(showChart);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("TargetVarianceChart switches to a captioned table and back", () => {
    render(<TargetVarianceChart data={REGIONS} />);
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan tabel" }));
    const table = expectAccessibleTable(/target, realisasi/i);
    expect(within(table).getByText("Kota A")).toBeInTheDocument();
    // A region with a target that did not report stays visible; one without a target does not belong here.
    expect(within(table).getByRole("row", { name: /Kota B/ })).toHaveTextContent("Belum lapor");
    expect(within(table).queryByText("Kota Tanpa Target")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Grafik" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("compares targets with gross revenue only", () => {
    render(<MonthlyTrendChart amountBasis="net" data={[{ period: "2025-08", actual: 850, target: 1000, targetedGross: 850, variance: 0, reportedRegencies: 1 }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan tabel" }));
    expect(screen.queryByRole("columnheader", { name: "Target" })).not.toBeInTheDocument();
    expect(screen.getByText(/Target hanya tersedia untuk basis bruto/)).toBeInTheDocument();
  });
});
