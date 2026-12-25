export type ApprovalStatus = "draft" | "under_review" | "approved" | "published";

export interface ApprovalWorkflow {
  id: string;
  uploadId: string;
  period?: string | null;
  status: ApprovalStatus;
  submittedBy?: string | null;
  submittedByName?: string | null;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  reviewMetadata?: Record<string, unknown>;
  approvedBy?: string | null;
  approvedAt?: string | null;
  publishedBy?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalWorkflowListItem extends ApprovalWorkflow {
  /** The reader brought this file in, and somebody else can approve it. */
  ownUpload: boolean;
  upload: {
    filename: string | null;
    /** Name of the uploader. */
    createdBy: string | null;
    rowCount: number | null;
    confirmedAt: string | null;
  };
}

export interface ApprovalListParams {
  status?: ApprovalStatus;
  period?: string;
  page?: number;
  pageSize?: number;
}

export interface ApprovalListResponse {
  data: ApprovalWorkflowListItem[];
  total: number;
}

export interface FiscalPeriodLock {
  period: string;
  lockedAt: string;
  lockedBy: string;
  reason?: string | null;
}

/** Approval reference carried on `GET /uploads` and `GET /uploads/:id` items. */
export interface UploadApprovalRef {
  workflowId: string;
  status: ApprovalStatus;
}
