import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ReportingMatrixTable } from "../ReportingMatrixTable";

import type { AnalyticsReportingMatrix, ReportingStatus } from "../../../types/analytics";

const PERIODS = ["2025-07", "2025-08"];
const STATUSES: ReportingStatus[] = ["reported", "delayed", "missing"];

function buildMatrix(count: number): AnalyticsReportingMatrix {
  return {
    summary: { expected: count * 2, reported: 0, missing: 0, delayed: 0, pending: 0, coveragePercentage: 0 },
    periods: PERIODS,
    regions: Array.from({ length: count }, (_, index) => ({
      regionId: `region-${index + 1}`,
      regionName: `Wilayah ${String(index + 1).padStart(3, "0")}`,
      total: null,
      months: PERIODS.map((period, periodIndex) => ({
        period,
        status: STATUSES[(index + periodIndex) % STATUSES.length],
        actual: null
      }))
    }))
  };
}

// Plain selectors: role queries over 50+ rows are slow enough to time out under a loaded runner.
function bodyRows() {
  return [...document.querySelectorAll<HTMLTableRowElement>("tbody tr")];
}

describe("ReportingMatrixTable", () => {
  it("shows 50 of 514 regions per page and paginates", () => {
    render(<ReportingMatrixTable data={buildMatrix(514)} onSelect={vi.fn()} />);

    expect(bodyRows()).toHaveLength(50);
    expect(screen.getByText("Menampilkan 1–50 dari 514")).toBeInTheDocument();
    expect(screen.getByText("Sebelumnya")).toBeDisabled();

    fireEvent.click(screen.getByText("Berikutnya"));
    expect(screen.getByText("Menampilkan 51–100 dari 514")).toBeInTheDocument();
    expect(bodyRows()[0].querySelector("th")).toHaveTextContent("Wilayah 051");

    for (let page = 2; page < 11; page += 1) {
      fireEvent.click(screen.getByText("Berikutnya"));
    }
    expect(screen.getByText("Menampilkan 501–514 dari 514")).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(14);
    expect(screen.getByText("Berikutnya")).toBeDisabled();
  }, 15_000);

  it("says for each region what it reported in total and what is left to do", () => {
    const row = (regionName: string, total: number | null, cells: Array<[ReportingStatus, boolean?]>) => ({
      regionId: regionName, regionName, total, months: cells.map(([status, hasValidationWarnings = false], index) => ({ period: PERIODS[index], status, actual: null, hasValidationWarnings }))
    });
    render(<ReportingMatrixTable onSelect={vi.fn()} data={{ ...buildMatrix(0), regions: [
      row("Lengkap", 1_500_000_000, [["reported"], ["reported"]]), row("Ada peringatan", 0, [["reported"], ["reported", true]]), row("Kurang", null, [["missing"], ["delayed"]]), row("Belum waktunya", 5, [["reported"], ["pending"]])
    ] }} />);
    const text = (name: string) => screen.getByRole("rowheader", { name }).closest("tr")!.textContent;
    expect(text("Lengkap")).toMatch(/Rp\s1,5\sM.*Lengkap$/);
    expect(text("Ada peringatan")).toMatch(/Rp\s0.*Perlu dicek$/);
    expect(text("Kurang")).toMatch(/—Belum 2$/);
    expect(text("Belum waktunya")).toMatch(/Menunggu$/);
    expect(screen.getByRole("button", { name: "Lihat detail Ada peringatan Agu 2025 (ada peringatan)" })).toBeInTheDocument();
  });

  it("toggles aria-sort when a header is clicked and reorders rows", () => {
    render(<ReportingMatrixTable data={buildMatrix(5)} onSelect={vi.fn()} />);
    const header = screen.getByRole("columnheader", { name: /Wilayah/ });
    expect(header).toHaveAttribute("aria-sort", "none");

    fireEvent.click(within(header).getByRole("button"));
    expect(header).toHaveAttribute("aria-sort", "ascending");
    expect(bodyRows()[0].querySelector("th")).toHaveTextContent("Wilayah 001");

    fireEvent.click(within(header).getByRole("button"));
    expect(header).toHaveAttribute("aria-sort", "descending");
    expect(bodyRows()[0].querySelector("th")).toHaveTextContent("Wilayah 005");
  });

  it("sorts a period column by status rank, reported first", () => {
    render(<ReportingMatrixTable data={buildMatrix(6)} onSelect={vi.fn()} />);
    const header = screen.getByRole("columnheader", { name: /Jul 2025/ });
    fireEvent.click(within(header).getByRole("button"));
    expect(header).toHaveAttribute("aria-sort", "descending");
    const statuses = bodyRows().map((row) => row.querySelectorAll("td")[1].textContent);
    expect(statuses).toEqual(["Melapor", "Melapor", "Terlambat", "Terlambat", "Belum lapor", "Belum lapor"]);
  });

  it("filters by region name after the debounce", async () => {
    render(<ReportingMatrixTable data={buildMatrix(514)} onSelect={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText("Cari wilayah"), { target: { value: "wilayah 51" } });
    await waitFor(() => expect(screen.getByText("Menampilkan 1–5 dari 5")).toBeInTheDocument());
    expect(bodyRows()).toHaveLength(5);
  });

  it("calls onSelect when a status cell is clicked", () => {
    const onSelect = vi.fn();
    render(<ReportingMatrixTable data={buildMatrix(3)} onSelect={onSelect} />);
    fireEvent.click(screen.getAllByRole("button", { name: /Lihat detail Wilayah 002/ })[0]);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ regionId: "region-2", regionName: "Wilayah 002", period: "2025-07" })
    );
  });

  it("tells data that is not published yet apart", () => {
    const matrix = buildMatrix(1);
    matrix.regions[0].months[0] = { ...matrix.regions[0].months[0], isPublished: false };
    render(<ReportingMatrixTable data={matrix} onSelect={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Jul 2025 \(belum dipublikasikan\)$/ })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /belum dipublikasikan/ })).toHaveLength(1);
  });

  it("marks only cells with a note with the indicator and labels them", () => {
    const matrix = buildMatrix(2);
    matrix.regions[0].months[1] = { ...matrix.regions[0].months[1], hasNote: true };
    render(<ReportingMatrixTable data={matrix} onSelect={vi.fn()} />);

    const indicators = screen.getAllByTestId("reporting-note-indicator");
    expect(indicators).toHaveLength(1);
    const noted = screen.getByRole("button", { name: /\(ada catatan\)$/ });
    expect(noted).toHaveAccessibleName(/Lihat detail Wilayah 001 .*\(ada catatan\)$/);
    expect(within(noted).getByTestId("reporting-note-indicator")).toBeInTheDocument();
  });
});
