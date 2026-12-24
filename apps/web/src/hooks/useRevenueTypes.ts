import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";

import { apiClient } from "../api/client";
import { parseRevenueTypes } from "../lib/analytics-params";

/** Revenue types a payment can have (`GET /revenue-types`); they change only with a release. */
export function useRevenueTypes() {
  return useQuery({
    queryKey: ["revenue-types"],
    queryFn: () => apiClient.getRevenueTypes(),
    staleTime: 60 * 60 * 1000
  });
}

/** The app-wide type filter in the URL (`?jenis=pkb`); empty means every type. */
export function useRevenueTypeFilter(): [string[], (types: string[]) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get("jenis");
  const types = useMemo(() => parseRevenueTypes(raw), [raw]);

  const setTypes = useCallback(
    (next: string[]) =>
      setSearchParams((current) => {
        const params = new URLSearchParams(current);
        if (next.length > 0) params.set("jenis", next.join(","));
        else params.delete("jenis");
        return params;
      }, { replace: true }),
    [setSearchParams]
  );

  return [types, setTypes];
}
