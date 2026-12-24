import type { UploadStatus } from "../types/upload";

export interface UploadLocation {
  uploadId: string | null;
  page: number;
}

export function readUploadLocation(params: URLSearchParams): UploadLocation {
  const parsedPage = Number(params.get("page"));
  return {
    uploadId: params.get("upload"),
    page: Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1
  };
}

export function writeUploadLocation(params: URLSearchParams, uploadId: string | null, page = 1): URLSearchParams {
  const nextParams = new URLSearchParams(params);
  if (uploadId) nextParams.set("upload", uploadId);
  else nextParams.delete("upload");
  if (page > 1) nextParams.set("page", String(Math.floor(page)));
  else nextParams.delete("page");
  return nextParams;
}

/**
 * Single source of truth for where an upload is in its lifecycle. The stepper,
 * the status label and the progress bar all read this value so they never disagree.
 */
export type UploadPhase = "idle" | "uploading" | "parsing" | "review" | "committing" | "done" | "failed" | "cancelled";

export interface UploadPhaseInput {
  /** Server status of the active upload; `null` while there is no upload or it has not loaded yet. */
  status: UploadStatus | null;
  /** The file is still being sent (`uploadMutation.isPending`). */
  uploading: boolean;
  /** Staged rows are still loading and none are available yet. */
  rowsLoading: boolean;
  /** Confirmation succeeded in this session (the server status may lag behind). */
  confirmed: boolean;
  /** Cancellation succeeded in this session. */
  cancelled?: boolean;
  /** Confirmation request in flight (`confirmMutation.isPending`). */
  committing?: boolean;
  /** An upload id is present in the URL. */
  hasUpload?: boolean;
}

export function deriveUploadPhase({
  status,
  uploading,
  rowsLoading,
  confirmed,
  cancelled = false,
  committing = false,
  hasUpload = status !== null
}: UploadPhaseInput): UploadPhase {
  if (uploading) return "uploading";
  if (confirmed || status === "persisted") return "done";
  if (cancelled || status === "cancelled") return "cancelled";
  if (status === "failed") return "failed";
  if (committing || status === "committing") return "committing";
  if (status === "queued" || status === "processing" || status === "parsing") return "parsing";
  if (!hasUpload) return "idle";
  if (status === null || rowsLoading) return "parsing";
  return "review";
}

/** Steps shown by the stepper, in order. */
export const UPLOAD_STEPS = ["Unggah", "Validasi", "Tinjau & Koreksi", "Konfirmasi"] as const;

const PHASE_STEP_INDEX: Record<UploadPhase, number> = {
  idle: 0,
  uploading: 0,
  parsing: 1,
  failed: 1,
  review: 2,
  cancelled: 2,
  committing: 3,
  done: 3
};

/** Zero-based index into `UPLOAD_STEPS` of the step the phase is on. */
export function uploadStepIndex(phase: UploadPhase): number {
  return PHASE_STEP_INDEX[phase];
}

/** Determinate progress (0–100) for `aria-valuenow`: step index / last step index × 100. */
export function uploadProgressPercent(phase: UploadPhase): number {
  return Math.round((uploadStepIndex(phase) / (UPLOAD_STEPS.length - 1)) * 100);
}
