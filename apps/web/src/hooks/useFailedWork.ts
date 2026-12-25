import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

const FAILED_WORK_KEY = ["failed-work"] as const;

export function useFailedWork() {
  return useQuery({ queryKey: FAILED_WORK_KEY, queryFn: () => apiClient.listFailedWork(), refetchInterval: 15_000 });
}

function useFailedWorkChange<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const queryClient = useQueryClient();
  // Also after a refusal: somebody else may have been faster.
  return useMutation({ mutationFn, onSettled: () => queryClient.invalidateQueries({ queryKey: FAILED_WORK_KEY }) });
}

export const useRetryFailedWork = () => useFailedWorkChange(apiClient.retryFailedWork);
export const useDismissFailedWork = () => useFailedWorkChange(apiClient.dismissFailedWork);
export const useRetryAllFailedWork = () => useFailedWorkChange((_: void) => apiClient.retryAllFailedWork());
