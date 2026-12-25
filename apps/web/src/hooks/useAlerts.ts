import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

import { UNREAD_COUNTS_KEY } from "./useNotifications";

import type { AlertListParams } from "../types/alert";

export const ALERTS_KEY = ["alerts"] as const;
const ALERTS_POLL_MS = 5 * 60_000;

export function useAlerts(params: AlertListParams, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...ALERTS_KEY, params], queryFn: () => apiClient.listAlerts(params), enabled, placeholderData: keepPreviousData, refetchInterval: ALERTS_POLL_MS, staleTime: 30_000
  });
}

export function useAlertAssignees(alertId: string | null) {
  return useQuery({ queryKey: ["alert-assignees", alertId], queryFn: () => apiClient.listAlertAssignees(alertId as string), enabled: alertId !== null });
}

function useAlertChange<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => Promise.all([ALERTS_KEY, UNREAD_COUNTS_KEY].map((queryKey) => queryClient.invalidateQueries({ queryKey }))) });
}

export const useMarkAlertsRead = () => useAlertChange((ids?: string[]) => apiClient.markAlertsRead(ids));
export const useAcknowledgeAlert = () => useAlertChange(apiClient.acknowledgeAlert);
export const useReopenAlert = () => useAlertChange(apiClient.reopenAlert);
export const useAssignAlert = () => useAlertChange(apiClient.assignAlert);
