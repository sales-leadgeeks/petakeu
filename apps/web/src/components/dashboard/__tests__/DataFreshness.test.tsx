import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useMonthOverview } from "../../../hooks/useAnalytics";
import { COVERAGE_WARN_THRESHOLD, DataFreshness, coverageBadgeFor } from "../DataFreshness";

import type { UserRole } from "../../../lib/auth";

const config = vi.hoisted(() => ({ appConfig: { publicMode: false, scenario: "normal" } }));
vi.mock("../../../config/app", () => config);
vi.mock("../../../hooks/useFreshness", () => ({
  useFreshness: () => ({ data: { dataAsOf: "2026-10-31T08:00:00.000Z", mvRefreshedAt: null, lastUploadId: null } })
}));
vi.mock("../../../hooks/useAnalytics", () => ({ useMonthOverview: vi.fn() }));
vi.mock("../../../hooks/useRevenueTypes", () => ({ useRevenueTypeFilter: () => [["pkb"], vi.fn()] }));

const mockedAnalytics = vi.mocked(useMonthOverview);

interface Kpis {
  reportingCoverage: number;
  reportingExpected: number;
  reportingSubmitted: number;
}

function setAnalytics(kpis: Kpis | undefined, state: { isSuccess?: boolean; isPlaceholderData?: boolean } = {}) {
  mockedAnalytics.mockReturnValue({
    data: kpis ? { kpis } : undefined,
    isSuccess: state.isSuccess ?? kpis !== undefined,
    isPlaceholderData: state.isPlaceholderData ?? false
  } as unknown as ReturnType<typeof useMonthOverview>);
}

function renderFreshness(role: UserRole | null = "viewer", period: string | undefined = "2026-10") {
  return render(<DataFreshness period={period} role={role} />);
}

const badge = () => screen.queryByTestId("coverage-badge");

describe("DataFreshness coverage badge", () => {
  beforeEach(() => {
    config.appConfig.publicMode = false;
    mockedAnalytics.mockReset();
  });

  it("keeps the Data per timestamp", () => {
    setAnalytics(undefined);
    renderFreshness();
    expect(screen.getByTestId("data-freshness")).toHaveTextContent(/^Data per /);
  });

  it("explains itself when it is pressed, as people with a touch screen do", () => {
    setAnalytics(undefined);
    render(<DataFreshness period="2025-08" role="viewer" />);
    // jsdom has none, and the arrow of the tooltip wants to know its size.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const button = screen.getByTestId("data-freshness");
    fireEvent.pointerDown(button, { pointerType: "touch" });
    fireEvent.pointerUp(button, { pointerType: "touch" });
    fireEvent.click(button);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Tampilan diperbarui otomatis setiap 15 menit");
    vi.unstubAllGlobals();
  });

  it("asks for the month and revenue types the pages show", () => {
    setAnalytics(undefined);
    renderFreshness();
    expect(mockedAnalytics).toHaveBeenLastCalledWith("2026-10", ["pkb"], { enabled: true });
  });

  it("shows no badge at or above the threshold", () => {
    expect(COVERAGE_WARN_THRESHOLD).toBe(80);
    setAnalytics({ reportingCoverage: 80, reportingExpected: 10, reportingSubmitted: 8 });
    renderFreshness();
    expect(badge()).toBeNull();
  });

  it("shows an amber badge at 50 % with the submitted/expected title", () => {
    setAnalytics({ reportingCoverage: 50, reportingExpected: 10, reportingSubmitted: 5 });
    renderFreshness();
    const el = screen.getByRole("status");
    expect(el).toHaveTextContent("Data belum lengkap (50%)");
    expect(el).toHaveAttribute("data-kind", "incomplete");
    expect(el).toHaveAttribute("title", "Data belum lengkap (50%): 5/10 kab/kota sudah melapor");
  });

  it("shows a neutral Belum ada data badge when nothing was submitted", () => {
    setAnalytics({ reportingCoverage: 0, reportingExpected: 10, reportingSubmitted: 0 });
    renderFreshness();
    const el = screen.getByRole("status");
    expect(el).toHaveTextContent("Belum ada data");
    expect(el).toHaveAttribute("data-kind", "empty");
    expect(el).not.toHaveTextContent("%");
  });

  it("shows no badge when no report is expected", () => {
    setAnalytics({ reportingCoverage: 0, reportingExpected: 0, reportingSubmitted: 0 });
    renderFreshness();
    expect(badge()).toBeNull();
  });

  it("does not fetch or show a badge in public mode", () => {
    config.appConfig.publicMode = true;
    setAnalytics({ reportingCoverage: 50, reportingExpected: 10, reportingSubmitted: 5 });
    renderFreshness("admin");
    expect(mockedAnalytics).toHaveBeenLastCalledWith(expect.anything(), ["pkb"], { enabled: false });
    expect(badge()).toBeNull();
  });

  it("fetches for viewer but not for the public role", () => {
    setAnalytics({ reportingCoverage: 50, reportingExpected: 10, reportingSubmitted: 5 });
    const { unmount } = renderFreshness("viewer");
    expect(mockedAnalytics).toHaveBeenLastCalledWith(expect.anything(), ["pkb"], { enabled: true });
    expect(badge()).not.toBeNull();
    unmount();

    renderFreshness("public");
    expect(mockedAnalytics).toHaveBeenLastCalledWith(expect.anything(), ["pkb"], { enabled: false });
    expect(badge()).toBeNull();
  });

  it("shows no badge while loading", () => {
    setAnalytics(undefined, { isSuccess: false });
    renderFreshness();
    expect(badge()).toBeNull();
  });

  it("never shows a previous period's coverage (isPlaceholderData)", () => {
    setAnalytics(
      { reportingCoverage: 50, reportingExpected: 10, reportingSubmitted: 5 },
      { isSuccess: true, isPlaceholderData: true }
    );
    renderFreshness();
    expect(badge()).toBeNull();
  });

  it("does not fetch before a period is known", () => {
    setAnalytics(undefined);
    render(<DataFreshness period={undefined} role="viewer" />);
    expect(mockedAnalytics).toHaveBeenLastCalledWith(undefined, ["pkb"], { enabled: false });
  });
});

describe("coverageBadgeFor", () => {
  it("floors values just under the threshold", () => {
    expect(coverageBadgeFor({ reportingCoverage: 79.9, reportingExpected: 1000, reportingSubmitted: 799 })?.label).toBe(
      "Data belum lengkap (79%)"
    );
  });

  it("never calls a few reports 0%", () => {
    expect(coverageBadgeFor({ reportingCoverage: 0.78, reportingExpected: 514, reportingSubmitted: 4 })?.label).toBe("Data belum lengkap (<1%)");
  });

  it("shows no badge when no region is expected to report", () => {
    expect(coverageBadgeFor({ reportingCoverage: 0, reportingExpected: 0, reportingSubmitted: 0 })).toBeNull();
  });

  it("returns null without kpis", () => {
    expect(coverageBadgeFor(undefined)).toBeNull();
  });
});
