import type { ApprovalStatus, ScopeActor } from './approval';

export type UploadStatus =
  | 'queued'
  | 'processing'
  | 'parsing'
  | 'parsed'
  | 'awaiting_confirmation'
  | 'committing'
  | 'persisted'
  | 'failed'
  | 'cancelled';

export type UploadFindingSeverity = 'error' | 'warning';

export interface UploadErrorDetail {
  id?: string;
  row: number;
  column: string;
  code?: string;
  severity?: UploadFindingSeverity;
  message: string;
  details?: Record<string, unknown>;
  acknowledged?: boolean;
}

export interface UploadSummary {
  totalRows: number;
  validRows: number;
  totalAmount: number;
  periodRange: {
    from?: string;
    to?: string;
  };
  errorCount?: number;
  warningCount?: number;
}

export interface UploadRecord {
  uploadId: string;
  filename: string;
  mimetype: string;
  size: number;
  status: UploadStatus;
  createdAt: string;
  updatedAt: string;
  hash: string;
  storagePath?: string;
  errorCount: number;
  errorFilePath?: string;
  fileUrl?: string | null;
  summary?: UploadSummary;
  errors?: UploadErrorDetail[];
  createdBy?: string | null;
  createdByName?: string | null;
  confirmedBy?: string | null;
  confirmedAt?: string | null;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  committedAt?: string | null;
  rowCount?: number;
  validRowCount?: number;
  warningCount?: number;
  /** Approval workflow of this upload (list/get only); `null` when never submitted. */
  approval?: UploadApprovalRef | null;
}

export interface UploadApprovalRef {
  workflowId: string;
  status: ApprovalStatus;
}

export interface UploadRequest {
  filename: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
  actor?: ScopeActor;
}

export interface UploadResult {
  uploadId: string;
  status: UploadStatus;
  hash: string;
  /** The same file is already in progress or saved; nothing new was started. */
  alreadyUploaded: boolean;
}

export interface StagedUploadRow {
  id: string;
  rowId?: string;
  uploadId: string;
  rowNumber: number;
  revision: number;
  rawValues: Record<string, unknown>;
  provinceRaw?: string | null;
  province?: string | null;
  regionRaw?: string | null;
  /** The name as written in the file, whatever an operator corrected since. */
  regionInFile?: string | null;
  codeBpsRaw?: string | null;
  sourceRaw?: string | null;
  source?: string | null;
  revenueType?: string | null;
  /** As the file or the operator put it; null when nobody said. */
  revenueTypeRaw: string | null;
  /** Position in the file when one row holds several months. */
  location?: string | null;
  /** Left out by the operator; never saved. */
  excluded?: boolean;
  /** Already stored with exactly these figures. */
  unchanged?: boolean;
  regionId?: string | null;
  regionLevel?: number | null;
  regionCode?: string | null;
  regionName?: string | null;
  provinceRegionId?: string | null;
  period?: string | null;
  grossAmount?: number | null;
  shareAmount?: number | null;
  netAmount?: number | null;
  targetAmount?: number | null;
  status: 'valid' | 'invalid' | 'pending';
  errorCount: number;
  warningCount: number;
  acknowledgedWarningIds: string[];
  findings: UploadErrorDetail[];
  createdAt: string;
  updatedAt: string;
}

export interface StagedRowPatch {
  province?: string | null;
  region?: string | null;
  codeBps?: string | null;
  source?: string | null;
  revenueType?: string | null;
  excluded?: boolean;
  period?: string | null;
  grossAmount?: number | string | null;
  shareAmount?: number | string | null;
  netAmount?: number | string | null;
  targetAmount?: number | string | null;
  acknowledgedWarningIds?: string[];
}

export interface ConfirmUploadInput {
  acknowledgedWarningIds?: string[];
}

export interface RegionAlias {
  id: string;
  aliasId?: string;
  alias: string;
  normalizedAlias: string;
  regionId: string;
  level: number;
  parentId?: string | null;
  active: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  region?: {
    code: string;
    name: string;
  };
  regionName?: string;
}

export interface RegionAliasInput {
  alias: string;
  regionId: string;
}
