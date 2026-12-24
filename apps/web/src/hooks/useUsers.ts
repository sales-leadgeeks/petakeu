import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

const USERS_KEY = ["users"] as const;

export function useUsers(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: [...USERS_KEY, "list"], queryFn: apiClient.listUsers, enabled: options.enabled ?? true });
}

export function useOpenInvites() {
  return useQuery({ queryKey: [...USERS_KEY, "invites"], queryFn: apiClient.listInvites });
}

/** A change to accounts or invitations; both lists are read again afterwards. */
export function useUserMutation<Input, Output>(mutationFn: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => queryClient.invalidateQueries({ queryKey: USERS_KEY }) });
}
