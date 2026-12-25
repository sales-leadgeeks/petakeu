import { useMutation, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

export const REPORTING_NOTE_MAX_LENGTH = 2000;

export function reportingDetailQueryKey(regionId: string | null | undefined, period: string | null | undefined) {
  return ["reporting-matrix-detail", regionId ?? null, period ?? null] as const;
}

/**
 * Save or delete the note of one reporting-matrix cell (operator+). Both refresh
 * the cell detail and every matrix, whose cells show which of them have one.
 */
export function useReportingNoteMutations(regionId: string | null, period: string | null) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: reportingDetailQueryKey(regionId, period) }),
      queryClient.invalidateQueries({ queryKey: ["reporting-matrix"] })
    ]);

  const save = useMutation({
    mutationFn: (note: string) => apiClient.upsertReportingNote(regionId as string, period as string, note),
    onSuccess: refresh
  });
  const remove = useMutation({
    mutationFn: () => apiClient.deleteReportingNote(regionId as string, period as string),
    onSuccess: refresh
  });

  return { save, remove };
}
