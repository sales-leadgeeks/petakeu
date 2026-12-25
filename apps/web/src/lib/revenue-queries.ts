import type { QueryClient } from "@tanstack/react-query";

/** Queries whose answer changes when figures are saved, published or given a target. */
const REVENUE_QUERY_KEYS = [
  "periods", "choropleth", "watchlist", "league", "analytics-overview", "analytics-forecast", "reporting-matrix", "reporting-matrix-detail", "freshness", "alerts", "unread-counts"
];

/** Every page that shows figures reads them again. */
export function refreshRevenueQueries(queryClient: QueryClient): Promise<unknown> {
  return Promise.all(REVENUE_QUERY_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}
