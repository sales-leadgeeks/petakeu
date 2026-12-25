import { useQuery } from "@tanstack/react-query";

import { apiClient, type RevenueFilters } from "../api/client";

const keyOf = ({ revenueTypes = [], provinceIds = [] }: RevenueFilters) => [revenueTypes, provinceIds];

export function useWatchlist(period: string | undefined, filters: RevenueFilters = {}) {
  return useQuery({
    queryKey: ["watchlist", period ?? null, ...keyOf(filters)],
    queryFn: () => apiClient.getWatchlist(period as string, filters),
    enabled: Boolean(period),
    staleTime: 2 * 60 * 1000
  });
}

export function useLeague(period: string | undefined, filters: RevenueFilters = {}) {
  return useQuery({
    queryKey: ["league", period ?? null, ...keyOf(filters)],
    queryFn: () => apiClient.getLeague(period as string, filters),
    enabled: Boolean(period),
    staleTime: 2 * 60 * 1000
  });
}
