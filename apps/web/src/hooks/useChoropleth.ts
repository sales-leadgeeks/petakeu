import { useQuery } from "@tanstack/react-query";

import { apiClient, type BoundariesQuery } from "../api/client";

import type { ComparisonMode } from "../types/comparison";

interface ChoroplethOptions {
  publicMode?: boolean;
  revenueTypes?: string[];
  level?: 1 | 2;
  /** Only the kabupaten/kota of this province. */
  parent?: string;
  comparison?: ComparisonMode;
}

export function useChoropleth(period: string | undefined, { publicMode = false, revenueTypes = [], level = 2, parent, comparison }: ChoroplethOptions = {}) {
  return useQuery({
    queryKey: ["choropleth", period ?? null, publicMode, revenueTypes, level, parent ?? null, comparison ?? null],
    queryFn: () => apiClient.getChoropleth(period as string, { publicMode, revenueTypes, level, parent, comparison }),
    enabled: Boolean(period),
    staleTime: 2 * 60 * 1000,
    placeholderData: (previousData) => previousData
  });
}

/** Boundaries of the shown regions. The earlier ones stay until the new ones are there: a province is also in the map of the country. */
export function useBoundaries({ level, parent, detail = false }: BoundariesQuery) {
  return useQuery({
    queryKey: ["boundaries", level, parent ?? null, detail],
    queryFn: () => apiClient.getBoundaries({ level, parent, detail }),
    staleTime: Infinity,
    placeholderData: (previousData) => previousData
  });
}
