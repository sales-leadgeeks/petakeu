import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";
import { refreshRevenueQueries } from "../lib/revenue-queries";

import type { RevenueTargetInput, RevenueTargetListParams } from "../types/analytics";

export const TARGETS_QUERY_KEY = ["targets"] as const;

/** Revenue targets for the given filters (`GET /analytics/targets`). */
export function useTargets(params: RevenueTargetListParams, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...TARGETS_QUERY_KEY, params],
    queryFn: () => apiClient.listTargets(params),
    enabled: options.enabled ?? true,
    placeholderData: (previous) => previous
  });
}

/** Upsert one target; refreshes the target list and every analytics overview. */
export function useRegisterTarget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: RevenueTargetInput) => apiClient.registerTarget(payload),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: TARGETS_QUERY_KEY }),
        refreshRevenueQueries(queryClient)
      ])
  });
}
