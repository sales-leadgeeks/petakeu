import { useQuery } from "@tanstack/react-query";

import { apiClient } from "../api/client";

export function useChoropleth(period: string | undefined, opts: { publicMode?: boolean; revenueTypes?: string[] } = {}) {
  const publicMode = Boolean(opts.publicMode);
  const revenueTypes = opts.revenueTypes ?? [];
  return useQuery({
    queryKey: ["choropleth", period ?? null, publicMode, revenueTypes],
    queryFn: () => apiClient.getChoropleth(period as string, { publicMode, revenueTypes }),
    enabled: Boolean(period),
    staleTime: 2 * 60 * 1000,
    placeholderData: (previousData) => previousData
  });
}
