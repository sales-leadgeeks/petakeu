import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../api/client";
import { emptyOverview } from "../../test/revenue-fixtures";
import { useAnalytics, useForecast, useMonthOverview, useReportingMatrix } from "../useAnalytics";

import type { ReactNode } from "react";
import type { AnalyticsOverviewParams } from "../../types/analytics";

vi.mock("../../api/client", () => ({ apiClient: { getAnalyticsOverview: vi.fn(), getReportingMatrix: vi.fn(), getForecast: vi.fn() } }));

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;

describe("analytics hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getAnalyticsOverview).mockResolvedValue(emptyOverview());
    vi.mocked(apiClient.getReportingMatrix).mockResolvedValue({ periods: [], regions: [], summary: { expected: 0, reported: 0, missing: 0, delayed: 0, pending: 0, coveragePercentage: 0 } });
    vi.mocked(apiClient.getForecast).mockResolvedValue({ period: "2026-03", regions: [], total: null, withoutTarget: 0 });
  });

  it("fills in what was not chosen", async () => {
    const { result } = renderHook(() => useAnalytics({ period: "2026-03" }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.getAnalyticsOverview).toHaveBeenCalledWith(expect.objectContaining({ period: "2026-03", provinceIds: [], revenueTypes: [], ranking: "total", amountBasis: "gross", comparison: "yoy" }));
  });

  it("asks for the matrix again only when it would be another one", async () => {
    const chosen: AnalyticsOverviewParams = { period: "2026-03", from: "2026-01", to: "2026-03", revenueTypes: ["pkb"], amountBasis: "net" };
    const client = new QueryClient();
    const { result, rerender } = renderHook((params: AnalyticsOverviewParams) => useReportingMatrix(params), {
      initialProps: chosen, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.getReportingMatrix).toHaveBeenCalledWith({ ...chosen, provinceIds: [] });
    // Ranking and comparison change nothing in it.
    rerender({ ...chosen, ranking: "growth", comparison: "mom" });
    expect(apiClient.getReportingMatrix).toHaveBeenCalledOnce();
    rerender({ ...chosen, from: "2026-02" });
    await waitFor(() => expect(apiClient.getReportingMatrix).toHaveBeenCalledTimes(2));
  });

  it("waits for a month before it asks about one", async () => {
    const { result } = renderHook(() => [useMonthOverview(undefined, []), useForecast(undefined)], { wrapper });
    expect(result.current.map((query) => query.fetchStatus)).toEqual(["idle", "idle"]);
    const { result: known } = renderHook(() => [useMonthOverview("2026-03", ["pkb"], { provinceIds: ["p"], comparison: "mom" }), useForecast("2026-03", { provinceIds: ["p"] })], { wrapper });
    await waitFor(() => expect(known.current.every((query) => query.isSuccess)).toBe(true));
    expect(apiClient.getAnalyticsOverview).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-03", to: "2026-03", provinceIds: ["p"], comparison: "mom" }));
    expect(apiClient.getForecast).toHaveBeenCalledWith("2026-03", { provinceIds: ["p"], revenueTypes: [] });
  });
});
