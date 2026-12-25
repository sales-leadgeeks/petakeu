import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";

import type { ReportTemplateInput } from "../types/report-template";

export const REPORT_TEMPLATES_QUERY_KEY = ["report-templates"] as const;

/** The shared report-template library (operator+ may read; admin writes). */
export function useReportTemplates(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: REPORT_TEMPLATES_QUERY_KEY,
    queryFn: () => apiClient.listReportTemplates(),
    enabled: options.enabled ?? true,
    staleTime: 60 * 1000
  });
}

/** Real figures of one month for the preview; they do not change while someone edits. */
export function useReportPreviewData() {
  return useQuery({ queryKey: ["report-preview-data"], queryFn: () => apiClient.getReportPreviewData(), staleTime: Infinity });
}

/** Loads one template in full; the list has only names. */
export function useLoadReportTemplate() {
  const queryClient = useQueryClient();
  return (id: string) => queryClient.fetchQuery({ queryKey: [...REPORT_TEMPLATES_QUERY_KEY, id], queryFn: () => apiClient.getReportTemplate(id) });
}

/** Create / update / delete (admin); each success refreshes every template query. */
export function useReportTemplateMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: REPORT_TEMPLATES_QUERY_KEY });

  const create = useMutation({
    mutationFn: (input: ReportTemplateInput) => apiClient.createReportTemplate(input),
    onSuccess: invalidate
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ReportTemplateInput }) => apiClient.updateReportTemplate(id, input),
    onSuccess: invalidate
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiClient.deleteReportTemplate(id),
    onSuccess: invalidate
  });

  return { create, update, remove };
}
