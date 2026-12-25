import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

export const UNREAD_COUNTS_KEY = ["unread-counts"] as const;
const NOTIFICATIONS_KEY = ["notifications"] as const;
const PREFERENCES_KEY = ["notification-preferences"] as const;
export const UNREAD_POLL_MS = 60_000;

/** Counts for the bell, asked once a minute while the page is in view. */
export function useUnreadCounts(enabled: boolean) {
  return useQuery({ queryKey: UNREAD_COUNTS_KEY, queryFn: () => apiClient.getUnreadCounts(), enabled, refetchInterval: UNREAD_POLL_MS, staleTime: UNREAD_POLL_MS / 2 });
}

export function useNotifications(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: ({ pageParam }) => apiClient.listNotifications(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => (page.meta.hasMore ? page.data[page.data.length - 1]?.id : undefined),
    enabled,
    staleTime: 0
  });
}

export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: apiClient.markNotificationsRead,
    onSettled: () => Promise.all([UNREAD_COUNTS_KEY, NOTIFICATIONS_KEY].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  });
}

export function useNotificationPreferences() {
  return useQuery({ queryKey: PREFERENCES_KEY, queryFn: () => apiClient.listNotificationPreferences() });
}

export function useSaveNotificationPreference() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: apiClient.saveNotificationPreference, onSuccess: (preferences) => queryClient.setQueryData(PREFERENCES_KEY, preferences) });
}
