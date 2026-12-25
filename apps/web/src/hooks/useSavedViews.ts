import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

export const SAVED_VIEWS_QUERY_KEY = ["saved-views"] as const;

/** One's own views and the team's, of both pages, so any page can open any view. */
export function useSavedViews(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: SAVED_VIEWS_QUERY_KEY,
    queryFn: () => apiClient.listSavedViews(),
    enabled: options.enabled ?? true,
    staleTime: 60 * 1000
  });
}

function useSavedViewChange<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => queryClient.invalidateQueries({ queryKey: SAVED_VIEWS_QUERY_KEY }) });
}

export const useCreateSavedView = () => useSavedViewChange(apiClient.createSavedView);
export const useUpdateSavedView = () => useSavedViewChange(apiClient.updateSavedView);
export const useDeleteSavedView = () => useSavedViewChange(apiClient.deleteSavedView);
