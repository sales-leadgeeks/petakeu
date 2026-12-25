import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MonthlyChart, niceTicks } from "../MonthlyChart";
import { ReportDocument } from "../ReportDocument";

import type { PrintableReport, ReportRegionRow } from "../../../types/printable-report";

const region = (id: string, name: string, gross: number | null): ReportRegionRow => ({
  regionId: id, regionCode: id, regionName: name, provinceId: "33", provinceName: "Jawa Tengah", reportedMonths: gross === null ? 0 : 1, actual: gross, averageMonthly: gross, surplus: null, deficit: null, gross, share: gross === null ? null : gross * 0.15, net: gross === null ? null : gross * 0.85,
  target: null, targetedGross: null, achievementPercentage: null, variance: null, previousActual: null, growthPercentage: null
});
const kudus = region("3319", "Kabupaten Kudus", 5e9);
const zero = region("3320", "Kabupaten Jepara", 0);
const silent = region("3321", "Kabupaten Demak", null);
const report: PrintableReport = {
  layout: {
    title: "Laporan Triwulan", letterhead: { organization: "BPKAD", address: "Jl. Pemuda 1\nSemarang", logo: "" }, footer: "",
    sections: [{ kind: "text", title: "Pengantar", text: "Halo" }, { kind: "summary", title: "Inti" }, { kind: "map", title: "Peta" }, { kind: "ranking", title: "Peringkat" }, { kind: "regions", title: "Lampiran 1: Rincian Wilayah", annex: true }],
    signature: { heading: "Semarang, 25 Desember 2026", position: "Kepala Badan", name: "Siti Aminah", nip: "1980" }
  },
  query: { from: "2026-01", to: "2026-03", amountBasis: "gross", rankingCriterion: "total", limited: true },
  totals: { gross: 5e9, share: 7.5e8, net: 4.25e9, target: null, achievementPercentage: null },
  regions: [kudus, zero, silent],
  ranking: [{ ...kudus, rank: 1, rankingValue: 5e9 }, { ...zero, rank: 2, rankingValue: 0 }], unranked: 1,
  months: [{ period: "2026-03", gross: 5e9, share: 7.5e8, net: 4.25e9, target: null, reported: 2, expected: 3 }],
  missing: [{ regionName: "Kabupaten Demak", provinceName: "Jawa Tengah", spans: ["Jan 2026", "Mar 2026"], count: 2 }], received: 7, expected: 9,
  map: { viewBox: [110, 6, 2, 2], provinces: [], classes: [{ min: 0, max: 5e9 }], regions: [{ id: "3319", name: "Kudus", path: "M0 0L1 1Z", classIndex: 0 }, { id: "3321", name: "Demak", path: "M0 0L1 1Z", classIndex: null }] },
  madeAt: "2026-12-25T00:00:00Z"
};

describe("ReportDocument", () => {
  it("shows the sections in their order, with the signature before the annexes", () => {
    const { container } = render(<ReportDocument report={report} />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Pengantar", "Inti", "Peta", "Peringkat", "Lampiran 1: Rincian Wilayah"]);
    const text = container.textContent ?? "";
    expect(text.indexOf("Siti Aminah")).toBeLessThan(text.indexOf("Lampiran 1"));
    expect(text).toContain("Januari 2026 s.d. Maret 2026");
    expect(text).toContain("Hanya wilayah dalam cakupan akses pembuat laporan");
  });

  it("tells a region that reported nothing from one that reported zero", () => {
    render(<ReportDocument report={report} />);
    const table = screen.getAllByRole("table").at(-1)!;
    expect(within(within(table).getByText("Kabupaten Jepara").closest("tr")!).getAllByText(/^Rp\s0$/)).toHaveLength(3);
    expect(within(table).getByText("Kabupaten Demak").closest("tr")).toHaveTextContent(/Belum lapor$/);
    expect(screen.getByRole("img", { name: /1 belum lapor/ })).toBeInTheDocument();
  });

  it("says which amounts it ranks by, and does not round a missed target away", () => {
    const ranked = { ...kudus, rankingValue: 99.96, growthPercentage: 0.04, previousActual: 1_000.5, rank: 1 };
    render(<ReportDocument report={{ ...report, query: { ...report.query, amountBasis: "share", rankingCriterion: "target_achievement" }, ranking: [ranked, { ...zero, rankingValue: -12, rank: 2 }] }} />);
    expect(screen.getByText("Peringkat dan peta menurut bagian provinsi")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Periode sebelumnya (bagian provinsi)" })).toBeInTheDocument();
    const [first, second] = [screen.getByText("99,96%").closest("tr")!, screen.getByText("-12,00%").closest("tr")!];
    expect(first).toHaveTextContent(/Rp 1\.000,50.*0,04%/);
    // A loss does not look like a gain.
    expect(first.querySelector(".bg-\\[\\#047857\\]")).not.toBeNull();
    expect(second.querySelector(".bg-\\[\\#be123c\\]")).not.toBeNull();
  });

  it("names the months that are missing per region, and the empty text only in a preview", () => {
    const layout = { ...report.layout, sections: [{ kind: "missing" as const, title: "Belum Lapor" }, { kind: "text" as const, title: "Catatan", text: "" }] };
    const { unmount } = render(<ReportDocument report={{ ...report, layout }} />);
    expect(screen.getByText("Jan 2026, Mar 2026").closest("tr")).toHaveTextContent(/Kabupaten Demak.*2$/);
    expect(screen.queryByText("(Teks belum diisi)")).not.toBeInTheDocument();
    unmount();
    render(<ReportDocument report={{ ...report, layout }} maxRows={8} />);
    expect(screen.getByText("(Teks belum diisi)")).toBeInTheDocument();
  });

  it("gives a reported zero its own entry on the map", () => {
    render(<ReportDocument report={{ ...report, map: { ...report.map!, regions: [...report.map!.regions, { id: "3320", name: "Jepara", path: "M0 0Z", classIndex: -1 }] } }} />);
    expect(screen.getByText("Rp 0 (1)")).toBeInTheDocument();
  });

  it("shortens long tables in a preview", () => {
    render(<ReportDocument report={report} maxRows={1} />);
    expect(screen.getByText("… dan 2 baris lainnya di berkas laporan")).toBeInTheDocument();
  });
});

describe("MonthlyChart", () => {
  it.each([[0, [0]], [5e9, [0, 2e9, 4e9, 6e9]], [1000, [0, 250, 500, 750, 1000]], [7, [0, 2, 4, 6, 8]]])("has clean steps up to %d", (max, ticks) => {
    expect(niceTicks(max)).toEqual(ticks);
  });

  it("marks months without a report instead of drawing a zero", () => {
    const month = { share: null, net: null, reported: 0, expected: 1 };
    render(<MonthlyChart months={[{ ...month, period: "2026-01", gross: null, target: 4e9 }, { ...month, period: "2026-02", gross: 5e9, target: null }, { ...month, period: "2026-03", gross: 0, target: null }]} />);
    expect(screen.getAllByText("belum lapor")).toHaveLength(1);
    expect(screen.getByRole("img", { name: /tertinggi Feb 2026/ })).toBeInTheDocument();
    expect(screen.getByText("Target")).toBeInTheDocument();
  });
});
