import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";
import { hasMinimumRouteRole } from "../config/routes";
import { refreshRevenueQueries } from "../lib/revenue-queries";

import type { UserRole } from "../lib/auth";
import type { ApprovalListParams } from "../types/approval";

export const APPROVALS_QUERY_KEY = ["approvals"] as const;
export const PERIOD_LOCKS_QUERY_KEY = ["period-locks"] as const;

export function useApprovals(filters: ApprovalListParams = {}, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...APPROVALS_QUERY_KEY, filters],
    queryFn: () => apiClient.listApprovals(filters),
    enabled: options.enabled ?? true,
    placeholderData: (previous) => previous
  });
}

/** Active fiscal period locks (viewer+). Public visitors never query it. */
export function usePeriodLocks(options: { role?: UserRole | null; enabled?: boolean } = {}) {
  const roleAllows = options.role === undefined ? true : hasMinimumRouteRole(options.role, "viewer");
  return useQuery({
    queryKey: PERIOD_LOCKS_QUERY_KEY,
    queryFn: () => apiClient.listPeriodLocks(),
    enabled: roleAllows && (options.enabled ?? true),
    staleTime: 30_000
  });
}

function useInvalidateApprovalData() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: APPROVALS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: PERIOD_LOCKS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: ["uploads"] }),
      queryClient.invalidateQueries({ queryKey: ["upload"] })
    ]);
}

export function useApprovalActions() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateApprovalData();
  const onSuccess = () => {
    void invalidate();
  };
  return {
    submit: useMutation({
      mutationFn: ({ uploadId, period }: { uploadId: string; period?: string }) => apiClient.submitApproval(uploadId, period),
      onSuccess
    }),
    review: useMutation({
      mutationFn: ({ workflowId, notes }: { workflowId: string; notes?: string }) => apiClient.reviewApproval(workflowId, notes),
      onSuccess
    }),
    approve: useMutation({
      mutationFn: (workflowId: string) => apiClient.approveApproval(workflowId),
      onSuccess
    }),
    publish: useMutation({
      mutationFn: (workflowId: string) => apiClient.publishApproval(workflowId),
      onSuccess: () => {
        onSuccess();
        void refreshRevenueQueries(queryClient);
      }
    })
  };
}

export function usePeriodLockActions() {
  const invalidate = useInvalidateApprovalData();
  const onSuccess = () => {
    void invalidate();
  };
  return {
    lock: useMutation({
      mutationFn: ({ period, reason }: { period: string; reason?: string }) => apiClient.lockPeriod(period, reason),
      onSuccess
    }),
    unlock: useMutation({
      mutationFn: ({ period, reason }: { period: string; reason?: string }) => apiClient.unlockPeriod(period, reason),
      onSuccess
    })
  };
}
