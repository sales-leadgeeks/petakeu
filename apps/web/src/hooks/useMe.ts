import { useQuery } from "@tanstack/react-query";

import { apiClient } from "../api/client";
import { useAuth } from "../lib/auth";

export const ME_QUERY_KEY = ["me"] as const;

/**
 * The caller's identity and region scope (`GET /api/me`). Disabled for visitors.
 */
export function useMe(options: { enabled?: boolean } = {}) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...ME_QUERY_KEY, user?.id],
    queryFn: () => apiClient.getMe(),
    enabled: (options.enabled ?? true) && user !== null,
    staleTime: 30_000
  });
}
