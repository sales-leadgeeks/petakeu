import type { UploadApprovalRef } from "./approval";

export type UploadStatus =
  | "queued"
  | "processing"
  | "parsing"
  | "parsed"
  | "awaiting_confirmation"
  | "committing"
  | "persisted"
  | "failed"
  | "cancelled";

export type ValidationSeverity = "error" | "warning" | "info";

export interface UploadValidationFinding {
  findingId: string;
  code?: string;
  severity: ValidationSeverity;
  column?: string | null;
  message: string;
  /** The figures a warning is about, by finding code. */
  details?: Record<string, unknown> | null;
}

export interface StagedUploadRow {
  rowId: string;
  rowNumber: number;
  /** Where the amount stands in the file, when the row number alone does not say it. */
  location: string | null;
  revision: number;
  regionId: string | null;
  regionCode: string | null;
  /** Official name of the recognised region. */
  regionName: string | null;
  /** The name the row is checked with: from the file, or as corrected. */
  regionRaw: string | null;
  /** The name as written in the file. */
  regionInFile: string | null;
  province: string | null;
  period: string | null;
  revenueType: string | null;
  /** As the file or the operator put it; null when nobody said. */
  revenueTypeRaw: string | null;
  grossAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  targetAmount: number | null;
  source: string | null;
  /** Left out by the operator; never saved. */
  excluded: boolean;
  /** Already stored with exactly these figures. */
  unchanged: boolean;
  findings: UploadValidationFinding[];
}

export interface UploadRowsMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface UploadRowsPage {
  data: StagedUploadRow[];
  meta: UploadRowsMeta;
}

/** Amounts are sent as typed ("1.500.000,50"); the server reads them by the same rules as a file. */
export interface UploadRowPatch {
  revision?: number;
  regionName?: string | null;
  province?: string | null;
  period?: string | null;
  revenueType?: string | null;
  grossAmount?: string | null;
  shareAmount?: string | null;
  netAmount?: string | null;
  targetAmount?: string | null;
  excluded?: boolean;
}

export interface UploadConfirmationInput {
  /** IDs of warning findings explicitly checked by the operator. */
  acknowledgedWarningIds: string[];
}

export interface RegionAlias {
  aliasId: string;
  alias: string;
  normalizedAlias?: string;
  regionId: string;
  regionName?: string;
  provinceId?: string;
  provinceName?: string;
  active?: boolean;
  region?: { code?: string; name: string };
  updatedAt?: string;
}

export interface RegionAliasUpdate {
  alias?: string;
  regionId?: string;
  active?: boolean;
}

export interface UploadErrorDetail {
  row: number;
  column: string;
  message: string;
}

export interface UploadSummary {
  totalRows: number;
  validRows: number;
  totalAmount: number;
  periodRange: {
    from?: string;
    to?: string;
  };
  excludedRows?: number;
  unchangedRows?: number;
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
  /** Whether this person may download the file as it was sent. */
  fileAvailable?: boolean;
  errorCount: number;
  errorFilePath?: string;
  summary?: UploadSummary;
  errors?: UploadErrorDetail[];
  rowCount?: number;
  warningCount?: number;
  /** Approval workflow for this upload; `null` when never submitted (absent on older APIs). */
  approval?: UploadApprovalRef | null;
  /** JWT `sub` of the uploader (`uploads.created_by`); absent on APIs that do not emit it. */
  createdBy?: string | null;
  createdByName?: string | null;
}

export interface UploadCreated {
  uploadId: string;
  status: UploadStatus;
  hash: string;
  /** The same file is already in progress or saved; nothing new was started. */
  alreadyUploaded: boolean;
}
