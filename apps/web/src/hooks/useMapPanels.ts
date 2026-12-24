import { useQuery } from "@tanstack/react-query";

import { apiClient } from "../api/client";

export function useWatchlist(period: string | undefined, revenueTypes: string[] = []) {
  return useQuery({
    queryKey: ["watchlist", period ?? null, revenueTypes],
    queryFn: () => apiClient.getWatchlist(period as string, revenueTypes),
    enabled: Boolean(period),
    staleTime: 2 * 60 * 1000
  });
}

export function useLeague(period: string | undefined, revenueTypes: string[] = []) {
  return useQuery({
    queryKey: ["league", period ?? null, revenueTypes],
    queryFn: () => apiClient.getLeague(period as string, revenueTypes),
    enabled: Boolean(period),
    staleTime: 2 * 60 * 1000
  });
}
