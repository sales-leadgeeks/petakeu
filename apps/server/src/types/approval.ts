import type { Role } from '../middleware/auth';

export const APPROVAL_STATUSES = ['draft', 'under_review', 'approved', 'published'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_EVENT_TYPES = ['submit', 'review', 'approve', 'publish'] as const;
export type ApprovalEventType = (typeof APPROVAL_EVENT_TYPES)[number];

export interface ApprovalActor {
  id: string;
  role: Role;
}

/** The caller as seen by region-scope enforcement (built from `req.user`). */
export type ScopeActor = ApprovalActor;

export interface ApprovalReviewInput {
  notes?: string;
  metadata?: Record<string, unknown>;
}

export interface ApprovalWorkflow {
  id: string;
  uploadId: string;
  period?: string | null;
  status: ApprovalStatus;
  submittedBy?: string | null;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  reviewMetadata: Record<string, unknown>;
  approvedBy?: string | null;
  approvedAt?: string | null;
  publishedBy?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalTransition {
  id: string;
  workflowId: string;
  eventType: ApprovalEventType;
  fromStatus?: ApprovalStatus | null;
  toStatus: ApprovalStatus;
  actorId: string;
  actorRole: Role;
  notes?: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface FiscalPeriodLock {
  period: string;
  lockedAt: string;
  lockedBy: string;
  reason?: string | null;
}

export interface ApprovalUploadSummary {
  filename: string | null;
  /** Name of the uploader. */
  createdBy: string | null;
  rowCount: number | null;
  confirmedAt: string | null;
}

export interface ApprovalWorkflowListItem extends ApprovalWorkflow {
  submittedByName: string | null;
  reviewedByName: string | null;
  approvedByName: string | null;
  publishedByName: string | null;
  /** Whoever asks brought this file in, and somebody else can approve it. */
  ownUpload: boolean;
  upload: ApprovalUploadSummary;
}

/**
 * Builds an SQL predicate restricting rows by the caller's region scope.
 * `uploadAlias` is the SQL alias of the `uploads` table; placeholders must be
 * numbered from `firstParamIndex`. Implemented by Step 5.3 (`scopeFilterSql`).
 */
export type ApprovalScopeFilter = (
  uploadAlias: string,
  firstParamIndex: number
) => { clause: string; params: unknown[] };

export interface ApprovalListOptions {
  status?: ApprovalStatus;
  period?: string;
  limit?: number;
  offset?: number;
  /** Region scope filter; `undefined` means unrestricted (until Step 5.3 wires it). */
  scope?: ApprovalScopeFilter;
  /** Who asks, to say which files are their own. */
  viewerId?: string;
}

export interface ApprovalListResult {
  data: ApprovalWorkflowListItem[];
  total: number;
}
