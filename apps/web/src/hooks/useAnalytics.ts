import { useQuery } from "@tanstack/react-query";

import { apiClient, type RevenueFilters } from "../api/client";
import { normalizeAnalyticsPeriod } from "../components/analytics/analytics-utils";

import type { AnalyticsOverviewParams } from "../types/analytics";
import type { ComparisonMode } from "../types/comparison";

const withDefaults = (params: AnalyticsOverviewParams) =>
  ({
    period: normalizeAnalyticsPeriod(params.period),
    from: normalizeAnalyticsPeriod(params.from),
    to: normalizeAnalyticsPeriod(params.to),
    provinceIds: params.provinceIds ?? [],
    revenueTypes: params.revenueTypes ?? [],
    ranking: params.ranking ?? "total",
    amountBasis: params.amountBasis ?? "gross",
    comparison: params.comparison ?? "yoy"
  }) satisfies AnalyticsOverviewParams;

/** `/analytics/overview` for a period, range and filters. The server applies the same defaults for absent filters. */
export function useAnalytics(params: AnalyticsOverviewParams, options: { enabled?: boolean } = {}) {
  const resolved = withDefaults(params);
  return useQuery({
    queryKey: ["analytics-overview", resolved],
    queryFn: () => apiClient.getAnalyticsOverview(resolved),
    enabled: options.enabled ?? true,
    staleTime: 5 * 60 * 1000,
    retry: 1,
    placeholderData: (previousData) => previousData
  });
}

/** Every region and month of the same choice. Apart from the overview, because it is several times as large. */
export function useReportingMatrix(params: AnalyticsOverviewParams) {
  const { period, from, to, provinceIds, revenueTypes, amountBasis } = withDefaults(params);
  const resolved = { period, from, to, provinceIds, revenueTypes, amountBasis };
  return useQuery({
    queryKey: ["reporting-matrix", resolved],
    queryFn: () => apiClient.getReportingMatrix(resolved),
    staleTime: 5 * 60 * 1000,
    retry: 1,
    placeholderData: (previousData) => previousData
  });
}

/** The figures of one month. Map, reports and the top bar share the cache entry without a province. */
export function useMonthOverview(period: string | undefined, revenueTypes: string[], options: { enabled?: boolean; provinceIds?: string[]; comparison?: ComparisonMode } = {}) {
  return useAnalytics({ period, from: period, to: period, revenueTypes, provinceIds: options.provinceIds, comparison: options.comparison }, { enabled: Boolean(period) && (options.enabled ?? true) });
}

/** Where the regions will stand at the end of the year of `period`. */
export function useForecast(period: string | undefined, { provinceIds = [], revenueTypes = [] }: RevenueFilters = {}) {
  return useQuery({
    queryKey: ["analytics-forecast", period ?? null, provinceIds, revenueTypes],
    queryFn: () => apiClient.getForecast(period as string, { provinceIds, revenueTypes }),
    enabled: Boolean(period),
    staleTime: 5 * 60 * 1000
  });
}
