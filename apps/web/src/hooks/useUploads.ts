import { useQuery } from "@tanstack/react-query";

import { apiClient } from "../api/client";

/** Poll interval of the upload history list while it is on screen. */
export const UPLOADS_POLL_MS = 15_000;

export interface UseUploadsOptions {
  /** Fetch only when true (e.g. operator+ on the Riwayat tab). Default `true`. */
  enabled?: boolean;
  /** Poll only while the list is visible; React Query also pauses when the document is hidden. Default `true`. */
  poll?: boolean;
}

/** The newest uploads (server returns at most 100, scope-filtered). */
export function useUploads({ enabled = true, poll = true }: UseUploadsOptions = {}) {
  return useQuery({
    queryKey: ["uploads"],
    queryFn: () => apiClient.listUploads(),
    enabled,
    refetchInterval: enabled && poll ? UPLOADS_POLL_MS : false
  });
}

export function useUpload(uploadId: string | null) {
  return useQuery({
    queryKey: ["upload", uploadId],
    queryFn: () => apiClient.getUpload(uploadId as string),
    enabled: Boolean(uploadId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "queued" || status === "processing" || status === "parsing" || status === "committing" || status === "parsed" ? 1500 : false;
    }
  });
}

export function useUploadRows(uploadId: string | null, page = 1, pageSize = 25, pollEmpty = true, onlyFindings = false) {
  return useQuery({
    queryKey: ["upload-rows", uploadId, page, pageSize, onlyFindings],
    queryFn: () => apiClient.getUploadRows(uploadId as string, { page, pageSize, onlyFindings }),
    enabled: Boolean(uploadId),
    placeholderData: (previousData) => previousData,
    // The worker may finish parsing after this query's first request. Keep
    // checking an empty page until staged rows are available; once rows are
    // present, the upload-status query owns the remaining lifecycle polling.
    refetchInterval: (query) => pollEmpty && (query.state.data?.meta.total ?? 0) === 0 ? 1500 : false
  });
}

/**
 * Fetch the complete staged dataset so validation gates do not accidentally
 * inspect only the currently visible page. The page query remains separate
 * for rendering/pagination; this query is the authoritative aggregate used
 * by the confirmation workflow.
 */
export function useAllUploadRows(uploadId: string | null, pollEmpty = true, pageSize = 1000) {
  return useQuery({
    queryKey: ["upload-rows-all", uploadId, pageSize],
    queryFn: async () => {
      const firstPage = await apiClient.getUploadRows(uploadId as string, { page: 1, pageSize });
      const totalPages = Math.max(firstPage.meta.totalPages, 1);
      if (totalPages === 1) return firstPage;

      const remainingPages = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, index) =>
          apiClient.getUploadRows(uploadId as string, { page: index + 2, pageSize })
        )
      );

      return {
        data: [firstPage, ...remainingPages].flatMap((page) => page.data),
        meta: {
          ...firstPage.meta,
          page: 1,
          pageSize,
          totalPages
        }
      };
    },
    enabled: Boolean(uploadId),
    placeholderData: (previousData) => previousData,
    // Only edits change these rows, and every edit asks for them again. Coming back to the window should not.
    refetchOnWindowFocus: false,
    refetchInterval: (query) => pollEmpty && (query.state.data?.meta.total ?? 0) === 0 ? 1500 : false
  });
}
