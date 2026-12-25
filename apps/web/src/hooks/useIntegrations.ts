import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

const KEY = ["integrations"] as const;

export const useApiKeys = () => useQuery({ queryKey: [...KEY, "keys"], queryFn: apiClient.listApiKeys });

/** Asks again every few seconds while a call is on its way, so that its outcome appears by itself. */
export const useWebhooks = () =>
  useQuery({
    queryKey: [...KEY, "webhooks"],
    queryFn: apiClient.listWebhooks,
    refetchInterval: ({ state }) => (state.data?.some(({ deliveries }) => deliveries.some(({ status, attempts }) => status === "sending" || (status === "waiting" && attempts === 0))) ? 3_000 : false)
  });

export function useIntegrationMutation<Input, Output>(mutationFn: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }) });
}
