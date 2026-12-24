import { useQuery } from "@tanstack/react-query";

import { apiClient } from "../api/client";
import { normalizeAnalyticsPeriod } from "../components/analytics/analytics-utils";

import type { AnalyticsOverviewParams } from "../types/analytics";

/** `/analytics/overview` for a period, range and filters. The server applies the same defaults for absent filters. */
export function useAnalytics(params: AnalyticsOverviewParams, options: { enabled?: boolean } = {}) {
  const resolved = {
    period: normalizeAnalyticsPeriod(params.period),
    from: normalizeAnalyticsPeriod(params.from),
    to: normalizeAnalyticsPeriod(params.to),
    provinceIds: params.provinceIds ?? [],
    revenueTypes: params.revenueTypes ?? [],
    ranking: params.ranking ?? "total",
    amountBasis: params.amountBasis ?? "gross"
  } satisfies AnalyticsOverviewParams;

  return useQuery({
    queryKey: ["analytics-overview", resolved],
    queryFn: () => apiClient.getAnalyticsOverview(resolved),
    enabled: options.enabled ?? true,
    staleTime: 5 * 60 * 1000,
    retry: 1,
    placeholderData: (previousData) => previousData
  });
}

/** The figures of one month. Map, reports and the top bar share this cache entry. */
export function useMonthOverview(period: string | undefined, revenueTypes: string[], options: { enabled?: boolean } = {}) {
  return useAnalytics({ period, from: period, to: period, revenueTypes }, { enabled: Boolean(period) && (options.enabled ?? true) });
}
