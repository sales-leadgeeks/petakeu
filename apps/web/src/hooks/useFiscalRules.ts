import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

import type { FiscalRuleInput } from "../types/fiscal-rule";

const FISCAL_RULES_QUERY_KEY = ["fiscal-rules"] as const;

export function useFiscalRules() {
  return useQuery({ queryKey: FISCAL_RULES_QUERY_KEY, queryFn: () => apiClient.listFiscalRules() });
}

export function usePreviewFiscalRule() {
  return useMutation({ mutationFn: (input: FiscalRuleInput) => apiClient.previewFiscalRule(input) });
}

export function useSaveFiscalRule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: FiscalRuleInput) => apiClient.createFiscalRule(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: FISCAL_RULES_QUERY_KEY })
  });
}

export function useEndFiscalRule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string; effectiveTo: string; reason: string }) => apiClient.endFiscalRule(id, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: FISCAL_RULES_QUERY_KEY })
  });
}
