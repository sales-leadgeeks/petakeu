import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  UploadCloud,
  X
} from "lucide-react";

import { useAllUploadRows, useUpload, useUploadRows } from "../hooks/useUploads";
import { saveFile } from "../lib/download";
import { useApprovalActions, usePeriodLocks } from "../hooks/useApprovals";
import { useMe } from "../hooks/useMe";
import { useRevenueTypes } from "../hooks/useRevenueTypes";
import { ApiHttpError, apiClient } from "../api/client";
import { formatPeriod } from "../components/analytics/analytics-utils";
import { formatNumber } from "../lib/format";
import { hasMinimumRouteRole } from "../config/routes";
import { useAuth } from "../lib/auth";
import { refreshRevenueQueries } from "../lib/revenue-queries";
import { APPROVAL_STATUS_LABELS, UPLOAD_PHASE_LABELS } from "../lib/labels";
import { collectInvalidRows, comparedFigures, rowPlace } from "../lib/upload-errors";
import { useUrlFilters } from "../lib/url-filters";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { InvalidRowsTable } from "../components/upload/InvalidRowsTable";
import { ReviewRowCards } from "../components/upload/ReviewRowCards";
import { ReviewRowTable } from "../components/upload/ReviewRowTable";
import { UploadContents } from "../components/upload/UploadContents";
import { UploadHistory } from "../components/upload/UploadHistory";
import { useReviewLayout } from "../components/upload/useReviewLayout";

import { UPLOAD_STEPS, deriveUploadPhase, readUploadLocation, uploadProgressPercent, uploadStepIndex, writeUploadLocation } from "./upload-workflow";

import type { ReviewRowsProps } from "../components/upload/ReviewRowEditor";
import type { StagedUploadRow, UploadRowPatch, UploadStatus, UploadValidationFinding } from "../types/upload";
import type { UploadPhase } from "./upload-workflow";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const PAGE_SIZE = 25;
/** Query keys whose data depends on persisted payments; refreshed after a confirmed upload. */

type UploadTab = "unggah" | "riwayat";

const UPLOAD_TAB_SPEC = {
  tab: { default: "unggah" as UploadTab, parse: (raw: string): UploadTab | null => (raw === "riwayat" ? "riwayat" : null) }
};

const UPLOAD_TABS: ReadonlyArray<{ id: UploadTab; label: string }> = [
  { id: "unggah", label: "Unggah" },
  { id: "riwayat", label: "Riwayat" }
];

/** Why a file cannot be imported, judged by its name; the server checks the content. */
function unsupportedReason(file: File): string | null {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx") || name.endsWith(".csv")) return null;
  if (name.endsWith(".xls")) return "Format .xls lama tidak didukung. Buka di Excel, simpan sebagai .xlsx, lalu unggah lagi.";
  return "Berkas tidak didukung. Gunakan Excel (.xlsx) atau CSV.";
}

function stepClasses(active: boolean, complete: boolean): string {
  if (active) return "border-emerald-600 bg-emerald-700 text-white";
  if (complete) return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300";
  return "border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400";
}

function isProcessingStatus(status: UploadStatus | null): boolean {
  return status === "queued" || status === "processing" || status === "parsing" || status === "committing";
}

function isReviewStatus(status: UploadStatus | null): boolean {
  return status === "parsed" || status === "awaiting_confirmation";
}

function isTerminalStatus(status: UploadStatus | null): boolean {
  return status === "persisted" || status === "cancelled" || status === "failed";
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== "" ? error.message : fallback;
}

function isStaleRevisionError(error: unknown): error is ApiHttpError {
  return error instanceof ApiHttpError && error.status === 409;
}

/** The server checked the file again and found that stored data, locks or rules changed since. */
function isOutdatedError(error: unknown): boolean {
  return error instanceof ApiHttpError && (error.details as { code?: unknown } | null)?.code === "UPLOAD_OUTDATED";
}

/** Periods named by a 409 period-lock response (`details.lockedPeriods`), if any. */
function lockedPeriodsFromError(error: unknown): string[] {
  if (!(error instanceof ApiHttpError) || error.status !== 409) return [];
  const details = error.details as { lockedPeriods?: unknown } | null | undefined;
  return Array.isArray(details?.lockedPeriods) ? details.lockedPeriods.filter((value): value is string => typeof value === "string") : [];
}

/** Server message of a 403 `REGION_SCOPE` response ("Anda tidak memiliki akses untuk wilayah: …"), if any. */
function regionScopeErrorMessage(error: unknown): string | null {
  if (!(error instanceof ApiHttpError) || error.status !== 403) return null;
  const details = error.details as { code?: unknown } | null | undefined;
  return details?.code === "REGION_SCOPE" ? error.message : null;
}

function lockedPeriodsNotice(periods: string[]): string {
  return `Periode ${periods.map((period) => formatPeriod(period)).join(", ")} terkunci oleh admin`;
}

function UploadSteps({ phase }: { phase: UploadPhase }) {
  const current = uploadStepIndex(phase);
  const finished = phase === "done";
  return (
    <ol aria-label="Tahapan unggah" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {UPLOAD_STEPS.map((label, index) => {
        const active = index === current;
        const complete = finished || index < current;
        return (
          <li key={label} aria-current={active ? "step" : undefined} data-testid="upload-step" className="flex items-center gap-2 text-xs font-bold">
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${stepClasses(active && !finished, complete)}`}>
              {complete ? <Check className="h-4 w-4" aria-hidden="true" /> : index + 1}
            </span>
            <span className={active ? "text-emerald-700 dark:text-emerald-300" : "text-slate-600 dark:text-slate-300"}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function UploadProgress({ phase }: { phase: UploadPhase }) {
  const value = uploadProgressPercent(phase);
  const label = UPLOAD_PHASE_LABELS[phase];
  const tone = phase === "failed" ? "bg-rose-500" : phase === "cancelled" ? "bg-slate-400" : "bg-emerald-500";
  return (
    <div
      role="progressbar"
      aria-label="Kemajuan unggah"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={label}
      data-testid="upload-progress"
      className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
    >
      <div className={`h-full rounded-full transition-[width] ${tone}`} style={{ width: `${value}%` }} />
    </div>
  );
}

export function UploadPage() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const liveStatusRef = useRef<HTMLParagraphElement | null>(null);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [showFindings, setShowFindings] = useState(false);
  const [acknowledged, setAcknowledged] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, UploadRowPatch>>({});
  const [aliasStatus, setAliasStatus] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saveErrorRowId, setSaveErrorRowId] = useState<string | null>(null);
  const [conflictRowId, setConflictRowId] = useState<string | null>(null);
  const [retryUploadFile, setRetryUploadFile] = useState<File | null>(null);
  const [confirmedLocally, setConfirmedLocally] = useState(false);
  const [cancelledLocally, setCancelledLocally] = useState(false);
  const [filters, setFilters] = useUrlFilters(UPLOAD_TAB_SPEC);
  const reviewLayout = useReviewLayout();

  const location = readUploadLocation(searchParams);
  const uploadId = location.uploadId;
  const page = location.page;
  const uploadQuery = useUpload(uploadId);
  const status = uploadQuery.data?.status ?? null;
  const approval = uploadQuery.data?.approval;
  const { role } = useAuth();
  const canSubmitApproval = hasMinimumRouteRole(role, "operator");
  const canViewHistory = hasMinimumRouteRole(role, "operator");
  const activeTab: UploadTab = canViewHistory ? filters.tab : "unggah";
  const locksQuery = usePeriodLocks({ role, enabled: Boolean(uploadId) });
  const meQuery = useMe({ enabled: hasMinimumRouteRole(role, "operator") });
  const myScope = meQuery.data?.scope;
  const { submit: submitApprovalMutation } = useApprovalActions();
  const pollRows = status === null || isProcessingStatus(status) || isReviewStatus(status);
  const rowsQuery = useUploadRows(uploadId, page, PAGE_SIZE, pollRows);
  const allRowsQuery = useAllUploadRows(uploadId, pollRows);
  const { data: revenueTypes = [] } = useRevenueTypes();
  const rows = useMemo(() => rowsQuery.data?.data ?? [], [rowsQuery.data?.data]);
  const allRows = useMemo(() => allRowsQuery.data?.data ?? rows, [allRowsQuery.data?.data, rows]);
  const allFindings = useMemo(() => allRows.flatMap((row) => row.findings), [allRows]);
  const blockingErrors = allFindings.filter((finding) => finding.severity === "error");
  const warnings = allFindings.filter((finding) => finding.severity === "warning");
  // A remark about the whole file repeats on every row; one checkbox covers all of them.
  const warningGroups = useMemo(() => {
    const groups = new Map<string, { message: string; places: string[]; findings: UploadValidationFinding[]; figures: string[] }>();
    for (const row of allRows) {
      for (const finding of row.findings) {
        if (finding.severity !== "warning") continue;
        const group = groups.get(finding.message) ?? { message: finding.message, places: [], findings: [], figures: [] };
        group.places.push(rowPlace(row));
        group.findings.push(finding);
        const compared = comparedFigures(finding);
        if (compared) group.figures.push(`${row.regionName ?? row.regionRaw ?? rowPlace(row)}${row.period ? `, ${formatPeriod(row.period)}` : ""}: ${compared}`);
        groups.set(finding.message, group);
      }
    }
    return [...groups.values()];
  }, [allRows]);
  const missingWarningAcknowledgements = warnings.filter((finding) => !acknowledged.has(finding.findingId));
  const acknowledgedWarningIds = warnings
    .filter((finding) => acknowledged.has(finding.findingId))
    .map((finding) => finding.findingId);
  const allWarningsAcknowledged = warnings.length > 0 && missingWarningAcknowledgements.length === 0;
  // What saving will write: rows left out, empty or already stored are not.
  const savedRowCount = allRows.filter((row) => !row.excluded && !row.unchanged && row.grossAmount !== null).length;
  const unchangedRowCount = allRows.filter((row) => !row.excluded && row.unchanged).length;
  const excludedRowCount = allRows.filter((row) => row.excluded).length;
  // Client-side hint only; the server enforces the scope on confirm/row edits.
  const outOfScopeRows = useMemo(() => {
    if (!myScope || myScope.unrestricted) return [];
    const allowed = new Set(myScope.regionIds);
    return allRows.filter((row) => !row.excluded && row.regionId !== null && !allowed.has(row.regionId));
  }, [allRows, myScope]);
  const lockedStagedPeriods = useMemo(() => {
    const locked = new Set((locksQuery.data ?? []).map((lock) => lock.period));
    const periods = new Set(allRows.filter((row) => !row.excluded).map((row) => row.period?.slice(0, 7)).filter((period): period is string => Boolean(period && locked.has(period))));
    return [...periods].sort();
  }, [allRows, locksQuery.data]);

  const setResumeLocation = (nextUploadId: string | null, nextPage = 1) => {
    setSearchParams(writeUploadLocation(searchParams, nextUploadId, nextPage), { replace: true });
  };

  useEffect(() => {
    if (message) liveStatusRef.current?.focus();
  }, [message]);

  useEffect(() => {
    const totalPages = rowsQuery.data?.meta.totalPages;
    if (!uploadId || !totalPages || page <= totalPages) return;
    setSearchParams(writeUploadLocation(searchParams, uploadId, totalPages), { replace: true });
  }, [page, rowsQuery.data?.meta.totalPages, searchParams, setSearchParams, uploadId]);

  const uploadMutation = useMutation({
    mutationFn: (selectedFile: File) => {
      const formData = new FormData();
      formData.append("file", selectedFile);
      return apiClient.uploadFile(formData);
    },
    onSuccess: (result, selectedFile) => {
      setFile(selectedFile);
      setResumeLocation(result.uploadId, 1);
      setRetryUploadFile(null);
      setMessage(result.alreadyUploaded ? "Berkas yang sama sudah pernah diunggah. Yang tampil adalah unggahan tersebut." : "Berkas diterima dan sedang diperiksa.");
      void queryClient.invalidateQueries({ queryKey: ["uploads"] });
    },
    onError: (error, selectedFile) => {
      setRetryUploadFile(selectedFile);
      setMessage(errorMessage(error, "Gagal mengunggah berkas."));
    }
  });

  const updateRowMutation = useMutation({
    mutationFn: ({ row, patch }: { row: StagedUploadRow; patch: UploadRowPatch }) =>
      apiClient.updateUploadRow(uploadId as string, row.rowId, { ...patch, revision: row.revision }),
    onSuccess: (_updated, variables) => {
      setDrafts((current) => {
        const next = { ...current };
        delete next[variables.row.rowId];
        return next;
      });
      setSaveErrorRowId(null);
      setConflictRowId(null);
      setMessage("Perubahan baris disimpan dan validasi dijalankan ulang.");
      void queryClient.invalidateQueries({ queryKey: ["upload-rows", uploadId] });
      void queryClient.invalidateQueries({ queryKey: ["upload-rows-all", uploadId] });
      void queryClient.invalidateQueries({ queryKey: ["upload", uploadId] });
    },
    onError: (error, variables) => {
      setSaveErrorRowId(variables.row.rowId);
      if (isStaleRevisionError(error)) {
        setConflictRowId(variables.row.rowId);
        setMessage("Baris berubah di sesi lain. Perubahan Anda dipertahankan; muat baris terbaru lalu simpan ulang.");
        void rowsQuery.refetch();
        void allRowsQuery.refetch();
      } else {
        setConflictRowId(null);
        setMessage(errorMessage(error, "Gagal memperbarui baris. Perubahan Anda dipertahankan; coba lagi."));
      }
    }
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      apiClient.confirmUpload(uploadId as string, {
        // Only what is on screen: a warning that appeared since must be read first.
        acknowledgedWarningIds
      }),
    onSuccess: () => {
      setConfirmedLocally(true);
      setMessage(
        `Konfirmasi berhasil. ${formatNumber(savedRowCount)} baris tersimpan` +
        `${unchangedRowCount > 0 ? `, ${formatNumber(unchangedRowCount)} sudah sama` : ""}${excludedRowCount > 0 ? `, ${formatNumber(excludedRowCount)} diabaikan` : ""}.`
      );
      void queryClient.invalidateQueries({ queryKey: ["upload", uploadId] });
      void queryClient.invalidateQueries({ queryKey: ["uploads"] });
      // A confirmed upload can add a month or change totals; refresh map data so /map shows it without a reload.
      void refreshRevenueQueries(queryClient);
    },
    onError: (error) => {
      const locked = lockedPeriodsFromError(error);
      setMessage(locked.length > 0 ? `${lockedPeriodsNotice(locked)}; unggahan tidak dapat dikonfirmasi.` : errorMessage(error, "Gagal mengonfirmasi unggahan. Coba lagi."));
      if (locked.length > 0) void locksQuery.refetch();
      if (isOutdatedError(error)) {
        // The findings were renewed, so earlier approvals no longer apply.
        setAcknowledged(new Set());
        void rowsQuery.refetch();
        void allRowsQuery.refetch();
      }
      void uploadQuery.refetch();
    }
  });

  const cancelMutation = useMutation({
    mutationFn: () => apiClient.cancelUpload(uploadId as string),
    onSuccess: () => {
      setCancelledLocally(true);
      setMessage("Unggahan dibatalkan dan tidak ada baris yang disimpan.");
      void queryClient.invalidateQueries({ queryKey: ["upload", uploadId] });
      void queryClient.invalidateQueries({ queryKey: ["uploads"] });
    },
    onError: (error) => {
      setMessage(errorMessage(error, "Gagal membatalkan unggahan. Coba lagi."));
      void uploadQuery.refetch();
    }
  });

  const hasRows = allRows.length > 0 || (allRowsQuery.data?.meta.total ?? rowsQuery.data?.meta.total ?? 0) > 0;
  const unsavedRows = allRows.filter((row) => Object.keys(drafts[row.rowId] ?? {}).length > 0);
  const canConfirm = unsavedRows.length === 0 && Boolean(uploadId) && isReviewStatus(status) && hasRows && !allRowsQuery.isError && Boolean(allRowsQuery.data) && blockingErrors.length === 0 && missingWarningAcknowledgements.length === 0 && lockedStagedPeriods.length === 0 && !confirmMutation.isPending && !cancelMutation.isPending;
  const confirmLockedPeriods = lockedPeriodsFromError(confirmMutation.error);
  const confirmScopeError = regionScopeErrorMessage(confirmMutation.error);

  const selectFile = (selectedFile: File | undefined) => {
    if (!selectedFile) return;
    const reason = unsupportedReason(selectedFile);
    if (reason) {
      setMessage(reason);
      return;
    }
    if (selectedFile.size > MAX_FILE_SIZE) {
      setMessage("Ukuran berkas melebihi batas 10 MB.");
      return;
    }
    setMessage(null);
    setFile(selectedFile);
    setRetryUploadFile(null);
    uploadMutation.mutate(selectedFile);
    if (inputRef.current) inputRef.current.value = "";
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => selectFile(event.target.files?.[0]);
  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    selectFile(event.dataTransfer.files?.[0]);
  };

  const clearLocalState = () => {
    // Otherwise an error about the previous file would stay on screen for this one.
    confirmMutation.reset();
    cancelMutation.reset();
    updateRowMutation.reset();
    submitApprovalMutation.reset();
    setAliasStatus({});
    setFile(null);
    setDrafts({});
    setAcknowledged(new Set());
    setShowFindings(false);
    setSaveErrorRowId(null);
    setConflictRowId(null);
    setRetryUploadFile(null);
    setConfirmedLocally(false);
    setCancelledLocally(false);
    setMessage(null);
  };

  const reset = () => {
    clearLocalState();
    setResumeLocation(null, 1);
  };

  /** Resume an upload picked from the Riwayat tab: one URL write sets the upload param and returns to the Unggah tab. */
  const openUploadFromHistory = (nextUploadId: string) => {
    clearLocalState();
    const next = writeUploadLocation(searchParams, nextUploadId, 1);
    next.delete("tab");
    setSearchParams(next, { replace: true });
  };

  const draftFor = (row: StagedUploadRow): UploadRowPatch => drafts[row.rowId] ?? {};
  const patchDraft = (row: StagedUploadRow, field: keyof UploadRowPatch, value: string) => {
    setDrafts((current) => ({ ...current, [row.rowId]: { ...current[row.rowId], [field]: value.trim() === "" ? null : value } }));
  };

  const toggleExcluded = (row: StagedUploadRow) => {
    setSaveErrorRowId(null);
    setConflictRowId(null);
    updateRowMutation.mutate({ row, patch: { excluded: !row.excluded } });
  };

  const saveDraft = (row: StagedUploadRow) => {
    const patch = draftFor(row);
    if (Object.keys(patch).length === 0) return;
    setSaveErrorRowId(null);
    setConflictRowId(null);
    updateRowMutation.mutate({ row, patch });
  };

  const retrySave = (row: StagedUploadRow) => {
    const patch = draftFor(row);
    if (Object.keys(patch).length === 0) return;
    setSaveErrorRowId(null);
    setConflictRowId(null);
    updateRowMutation.mutate({ row, patch });
  };

  const downloadTemplate = async () => {
    try {
      saveFile(await apiClient.downloadUploadTemplate(), "template-setoran-petakeu.xlsx");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Templat belum dapat diunduh.");
    }
  };

  const saveAlias = async (row: StagedUploadRow) => {
    if (!row.regionId || !row.regionInFile) return;
    try {
      await apiClient.createRegionAlias({ alias: row.regionInFile, regionId: row.regionId });
      setAliasStatus((current) => ({ ...current, [row.rowId]: "Diingat untuk baris lain dan berkas berikutnya." }));
      // Any edit checks the whole file again, which now recognises the same name in other rows.
      updateRowMutation.mutate({ row, patch: { excluded: row.excluded } });
    } catch (error) {
      setAliasStatus((current) => ({
        ...current,
        [row.rowId]: error instanceof Error ? error.message : "Alias belum dapat disimpan."
      }));
    }
  };

  const statusLoading = Boolean(uploadId) && uploadQuery.isLoading && !uploadQuery.data;
  const totalRowCount = rowsQuery.data?.meta.total ?? uploadQuery.data?.rowCount ?? null;
  const rowCountLabel = totalRowCount === null ? "— baris" : `${formatNumber(totalRowCount)} baris`;
  const validationSummary = blockingErrors.length > 0
    ? `Validasi menemukan ${formatNumber(blockingErrors.length)} kesalahan (${rowCountLabel})`
    : `Tidak ada kesalahan (${rowCountLabel})`;
  const phase = deriveUploadPhase({
    status: statusLoading ? null : status,
    uploading: uploadMutation.isPending,
    rowsLoading: rowsQuery.isLoading && !hasRows,
    confirmed: confirmedLocally,
    cancelled: cancelledLocally,
    committing: confirmMutation.isPending,
    hasUpload: Boolean(uploadId)
  });
  const phaseLabel = UPLOAD_PHASE_LABELS[phase];
  // Review stays on screen while a confirmation request is in flight; only server-side committing hides it.
  const parsing = phase === "uploading" || phase === "parsing" || (phase === "committing" && status === "committing");
  const confirmed = phase === "done";
  const failed = phase === "failed";
  const cancelled = phase === "cancelled";
  const invalidRows = useMemo(() => collectInvalidRows(allRows), [allRows]);
  const reviewRowsProps: ReviewRowsProps = {
    rows,
    draftFor,
    onPatch: patchDraft,
    onSave: saveDraft,
    onRetry: retrySave,
    onSaveAlias: myScope && !myScope.unrestricted ? undefined : (row) => void saveAlias(row),
    onToggleExcluded: toggleExcluded,
    revenueTypes,
    aliasStatus,
    saveErrorRowId,
    conflictRowId,
    savePending: updateRowMutation.isPending
  };
  const reviewReady = Boolean(uploadId) && !uploadQuery.isError && !parsing && !confirmed && !cancelled && !isTerminalStatus(status) && (isReviewStatus(status) || Boolean(rowsQuery.data));

  const tabList = canViewHistory && (
    <div role="tablist" aria-label="Bagian halaman unggah" className="flex gap-2">
      {UPLOAD_TABS.map((tab, index) => {
        const selected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            id={`upload-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`upload-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => setFilters({ tab: tab.id })}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              const next = UPLOAD_TABS[(index + (event.key === "ArrowRight" ? 1 : UPLOAD_TABS.length - 1)) % UPLOAD_TABS.length];
              setFilters({ tab: next.id });
              document.getElementById(`upload-tab-${next.id}`)?.focus();
            }}
            className={`min-h-11 rounded-full border px-4 text-xs font-bold transition ${
              selected ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-emerald-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-emerald-700"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );

  if (activeTab === "riwayat") {
    return (
      <div className="mx-auto max-w-[1500px] space-y-5 pb-12">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-heading dark:text-slate-100">Unggah data</h1>
        {tabList}
        <Card id="upload-panel-riwayat" role="tabpanel" aria-labelledby="upload-tab-riwayat" className="border-slate-200/80 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg text-slate-900 dark:text-slate-100">Riwayat unggahan</CardTitle>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Pilih unggahan untuk melanjutkan tinjauan atau melihat hasilnya.</p>
          </CardHeader>
          <CardContent>
            <UploadHistory onOpenUpload={openUploadFromHistory} />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 pb-12">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-heading dark:text-slate-100">Unggah data</h1>
      {tabList}
      <div id="upload-panel-unggah" role={canViewHistory ? "tabpanel" : undefined} aria-labelledby={canViewHistory ? "upload-tab-unggah" : undefined} className="space-y-5">
      <Card className="border-slate-200/80 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <CardHeader className="gap-4 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
              <UploadCloud className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 dark:text-emerald-300">Otomasi validasi</p>
              <CardTitle className="mt-1 text-xl text-slate-900 dark:text-slate-100">Unggah laporan keuangan</CardTitle>
              <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">Unggah → Validasi → Tinjau & Koreksi → Konfirmasi. Berkas asli disimpan sebagai bukti audit.</p>
            </div>
          </div>
          <Button type="button" variant="outline" onClick={() => void downloadTemplate()} className="gap-2">
            <Download className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
            Unduh Templat Excel
          </Button>
        </CardHeader>
        <CardContent className="space-y-5">
          <UploadSteps phase={phase} />
          {phase !== "idle" && <UploadProgress phase={phase} />}

          {myScope && role !== "admin" && (
            <p
              data-testid="upload-scope-notice"
              className={`rounded-xl border p-3 text-xs font-bold ${myScope.unrestricted ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"}`}
            >
              {myScope.unrestricted
                ? "Akses Anda belum dibatasi ke wilayah tertentu."
                : `Anda hanya dapat mengunggah data untuk: ${myScope.regions.map((region) => region.name).join(", ") || "—"}`}
            </p>
          )}

          {!uploadId && (
            <label
              htmlFor="upload-file"
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`block cursor-pointer rounded-3xl border-2 border-dashed p-10 text-center transition ${
                dragging ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40" : "border-slate-200 bg-slate-50/70 hover:border-emerald-300 hover:bg-emerald-50/50 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-emerald-700 dark:hover:bg-emerald-950/40"
              }`}
            >
              <FileSpreadsheet className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <p className="mt-3 text-sm font-bold text-slate-800 dark:text-slate-100">Tarik berkas Excel / CSV ke area ini</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Excel (.xlsx) atau CSV, maksimal 10 MB dan 35.000 angka. Judul, baris total, dan kolom per bulan dikenali.</p>
              <span className="mt-4 inline-flex rounded-full bg-emerald-700 px-4 py-2 text-xs font-bold text-white">Pilih berkas</span>
              <input ref={inputRef} id="upload-file" type="file" accept=".xlsx,.csv" onChange={onInputChange} className="sr-only" />
            </label>
          )}

          {uploadId && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3 dark:border-slate-700 dark:bg-slate-800/60">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-slate-500 dark:text-slate-400">Berkas aktif</p>
                  <p className="mt-1 flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-slate-100"><FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />{file?.name ?? uploadQuery.data?.filename ?? uploadId}</p>
                  <p className="mt-1 font-mono text-[10px] text-slate-600 dark:text-slate-300">ID: {uploadId} • {rowCountLabel}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-2" role="status" aria-live="polite">
                    {parsing && <Loader2 className="h-4 w-4 animate-spin text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
                    <span data-testid="upload-phase-label">{phaseLabel}</span>
                  </span>
                  {approval !== undefined && (
                    <span data-testid="upload-approval-status" className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                      Persetujuan: {approval && approval.status !== "draft" ? APPROVAL_STATUS_LABELS[approval.status] : "Belum diajukan"}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3 dark:border-slate-700">
                <div className={`flex items-center gap-2 text-xs font-bold ${blockingErrors.length > 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300"}`} data-testid="upload-validation-summary">
                  {blockingErrors.length > 0 ? <AlertCircle className="h-4 w-4" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                  <span>{validationSummary}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 underline dark:text-slate-300" onClick={() => setShowFindings((value) => !value)}>
                    <AlertCircle className="h-4 w-4" aria-hidden="true" />{showFindings ? "Sembunyikan rincian validasi" : "Lihat Rincian Validasi"}
                  </button>
                  <Button type="button" size="sm" variant="outline" onClick={reset}>Unggah Berkas Baru</Button>
                </div>
              </div>

              {showFindings && !reviewReady && uploadId && <InvalidRowsTable items={invalidRows} uploadId={uploadId} />}
              {uploadQuery.isError && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-300" role="alert">
                  <span>Detail status belum tersedia.</span>
                  <Button type="button" size="sm" variant="outline" disabled={uploadQuery.isFetching} onClick={() => void uploadQuery.refetch()}>
                    <RefreshCw className={`mr-1 h-3.5 w-3.5 ${uploadQuery.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />Muat ulang status
                  </Button>
                </div>
              )}
              {rowsQuery.isError && !parsing && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-rose-700 dark:text-rose-300" role="alert">
                  <span>Gagal memuat baris hasil pembacaan berkas.</span>
                  <Button type="button" size="sm" variant="outline" disabled={rowsQuery.isFetching} onClick={() => void rowsQuery.refetch()}>
                    <RefreshCw className={`mr-1 h-3.5 w-3.5 ${rowsQuery.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />Muat ulang baris
                  </Button>
                </div>
              )}
              {allRowsQuery.isError && !parsing && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-rose-700 dark:text-rose-300" role="alert">
                  <span>Validasi seluruh halaman belum tersedia; konfirmasi ditahan.</span>
                  <Button type="button" size="sm" variant="outline" disabled={allRowsQuery.isFetching} onClick={() => void allRowsQuery.refetch()}>
                    <RefreshCw className={`mr-1 h-3.5 w-3.5 ${allRowsQuery.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />Muat ulang semua baris
                  </Button>
                </div>
              )}
            </div>
          )}

          {message && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
              <p ref={liveStatusRef} tabIndex={-1} className="outline-none focus-visible:ring-2 focus-visible:ring-emerald-500" role="status" aria-live="polite">{message}</p>
              {retryUploadFile && !uploadId && (
                <Button type="button" size="sm" variant="outline" disabled={uploadMutation.isPending} onClick={() => uploadMutation.mutate(retryUploadFile)}>
                  <RefreshCw className={`mr-1 h-3.5 w-3.5 ${uploadMutation.isPending ? "animate-spin" : ""}`} aria-hidden="true" />Coba unggah lagi
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {uploadId && uploadQuery.data?.status === "persisted" && (
        <Card className="border-slate-200/80 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg text-slate-900 dark:text-slate-100">Isi yang disimpan</CardTitle>
          </CardHeader>
          <CardContent><UploadContents uploadId={uploadId} /></CardContent>
        </Card>
      )}

      {reviewReady && (
        <Card className="border-slate-200/80 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-cyan-700 dark:text-cyan-300">Tinjauan baris sementara</p>
                <CardTitle className="mt-1 text-lg text-slate-900 dark:text-slate-100">Tinjau dan koreksi baris</CardTitle>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Perbaiki atau abaikan baris yang salah, setujui peringatan, lalu simpan semua baris sekaligus.</p>
              </div>
              <div className="flex gap-2 text-xs font-bold">
                <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">{formatNumber(blockingErrors.length)} kesalahan</span>
                <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">{formatNumber(warnings.length)} peringatan</span>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {!hasRows && <p className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">Belum ada baris hasil pembacaan berkas.</p>}
            {hasRows && (
              <>
                {reviewLayout === "table" ? <ReviewRowTable {...reviewRowsProps} /> : <ReviewRowCards {...reviewRowsProps} />}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Menampilkan {rows.length} dari {rowsQuery.data?.meta.total ?? rows.length} baris.</p>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" aria-label="Halaman sebelumnya" disabled={page <= 1} onClick={() => setResumeLocation(uploadId, Math.max(1, page - 1))}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></Button>
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Halaman {page} / {rowsQuery.data?.meta.totalPages ?? 1}</span>
                    <Button type="button" variant="outline" size="sm" aria-label="Halaman berikutnya" disabled={page >= (rowsQuery.data?.meta.totalPages ?? 1)} onClick={() => setResumeLocation(uploadId, page + 1)}><ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
                  </div>
                </div>

                {warnings.length > 0 && (
                  <fieldset className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-800 dark:bg-amber-950/40">
                    <legend className="px-1 text-xs font-extrabold text-amber-900 dark:text-amber-200">Setujui peringatan sebelum konfirmasi</legend>
                    <label className="flex items-center gap-2 border-b border-amber-200 pb-2 text-xs font-bold text-amber-900 dark:border-amber-800 dark:text-amber-200">
                      <input
                        type="checkbox"
                        checked={allWarningsAcknowledged}
                        onChange={(event) => setAcknowledged(new Set(event.target.checked ? warnings.map((warning) => warning.findingId) : []))}
                        className="h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500 dark:text-amber-400"
                      />
                      Setujui semua {formatNumber(warnings.length)} peringatan
                    </label>
                    <div className="max-h-72 space-y-2 overflow-y-auto" tabIndex={0} aria-label="Daftar peringatan">
                    {warningGroups.map(({ message: warning, places, findings, figures }) => {
                      const rowsLabel = places.length > 5
                        ? `${formatNumber(places.length)} baris`
                        : places.every((place) => place.startsWith("Baris "))
                          ? `Baris ${places.map((place) => place.slice(6)).join(", ")}`
                          : places.join("; ");
                      return (
                        <div key={warning} className="text-xs text-amber-900 dark:text-amber-200">
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={findings.every((finding) => acknowledged.has(finding.findingId))}
                            aria-label={`Setujui peringatan ${rowsLabel.toLowerCase()}: ${warning}`}
                            onChange={(event) =>
                              setAcknowledged((current) => {
                                const next = new Set(current);
                                for (const finding of findings) {
                                  if (event.target.checked) next.add(finding.findingId);
                                  else next.delete(finding.findingId);
                                }
                                return next;
                              })
                            }
                            className="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500 dark:text-amber-400"
                          />
                          <span><span className="font-bold">{rowsLabel}:</span> {warning}</span>
                        </label>
                        {figures.length > 0 && (
                          <details className="ml-6 mt-1" open={figures.length <= 5}>
                            <summary className="cursor-pointer font-bold">Lihat {formatNumber(figures.length)} nilai</summary>
                            <ul className="mt-1 space-y-0.5 tabular-nums">
                              {figures.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}
                            </ul>
                          </details>
                        )}
                        </div>
                      );
                    })}
                    </div>
                  </fieldset>
                )}

                <p className="text-xs text-slate-600 dark:text-slate-300" data-testid="upload-save-summary">
                  Akan disimpan: <strong>{formatNumber(savedRowCount)}</strong> baris
                  {unchangedRowCount > 0 && <> · sudah tersimpan: {formatNumber(unchangedRowCount)}</>}
                  {excludedRowCount > 0 && <> · diabaikan: {formatNumber(excludedRowCount)}</>}
                </p>
                {unsavedRows.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="alert" data-testid="upload-unsaved-notice">
                    <span>Perubahan belum disimpan: {unsavedRows.slice(0, 5).map(rowPlace).join("; ")}{unsavedRows.length > 5 && ", …"}. Simpan barisnya sebelum konfirmasi.</span>
                    <Button type="button" size="sm" variant="outline" onClick={() => setDrafts({})}>Buang perubahan</Button>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 underline dark:text-slate-300" onClick={() => setShowFindings((value) => !value)}>
                    <AlertCircle className="h-4 w-4" aria-hidden="true" />{showFindings ? "Sembunyikan rincian validasi" : "Lihat Rincian Validasi"}
                  </button>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className="gap-2" disabled={cancelMutation.isPending || confirmMutation.isPending} onClick={() => cancelMutation.mutate()}><X className="h-4 w-4" aria-hidden="true" />Batalkan</Button>
                    <Button type="button" className="gap-2 bg-emerald-700 hover:bg-emerald-800" disabled={!canConfirm} onClick={() => confirmMutation.mutate()}><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{confirmMutation.isError ? "Coba konfirmasi lagi" : "Konfirmasi & simpan"}</Button>
                  </div>
                </div>
                {cancelMutation.isError && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300" role="alert">Pembatalan gagal. Status mungkin berubah di sesi lain; coba lagi setelah memuat status.</p>}
                {outOfScopeRows.length > 0 && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="alert" data-testid="upload-scope-warning">
                    {outOfScopeRows.length} baris berada di luar cakupan wilayah Anda ({outOfScopeRows.slice(0, 5).map(rowPlace).join("; ")}{outOfScopeRows.length > 5 && ", …"}). Konfirmasi akan ditolak server.
                  </p>
                )}
                {lockedStagedPeriods.length > 0 && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="alert" data-testid="upload-locked-notice">
                    {lockedPeriodsNotice(lockedStagedPeriods)}. Konfirmasi ditahan sampai kunci dibuka.
                  </p>
                )}
                {confirmMutation.isError && (
                  <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300" role="alert" data-testid="upload-confirm-error">
                    {confirmLockedPeriods.length > 0
                      ? `${lockedPeriodsNotice(confirmLockedPeriods)}; unggahan tidak dapat dikonfirmasi.`
                      : confirmScopeError ?? errorMessage(confirmMutation.error, "Konfirmasi gagal. Periksa status terbaru lalu gunakan tombol coba lagi.")}
                  </p>
                )}
                {showFindings && uploadId && <InvalidRowsTable items={invalidRows} uploadId={uploadId} />}
              </>
            )}
          </CardContent>
        </Card>
      )}

      {failed && (
        <Card className="border-rose-200 bg-rose-50/70 shadow-sm dark:border-rose-800 dark:bg-rose-950/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
            <div className="flex items-center gap-3" role="alert" aria-live="assertive">
              <AlertCircle className="h-8 w-8 text-rose-700 dark:text-rose-300" aria-hidden="true" />
              <div>
                <h2 className="text-lg font-extrabold text-rose-900 dark:text-rose-200">Pemrosesan unggahan gagal</h2>
                <p className="mt-1 text-xs text-rose-800 dark:text-rose-300" data-testid="upload-failure-reason">{uploadQuery.data?.errors?.[0]?.message ?? "Berkas ini tidak dapat diproses."}</p>
              </div>
            </div>
            <Button type="button" variant="outline" className="gap-2" onClick={reset}><RefreshCw className="h-4 w-4" aria-hidden="true" />Unggah berkas lain</Button>
          </CardContent>
        </Card>
      )}

      {confirmed && (
        <Card className="border-emerald-200 bg-emerald-50/60 shadow-sm dark:border-emerald-800 dark:bg-emerald-950/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
            <div className="flex items-center gap-3"><CheckCircle2 className="h-8 w-8 text-emerald-700 dark:text-emerald-300" aria-hidden="true" /><div><h2 className="text-lg font-extrabold text-emerald-900 dark:text-emerald-200">Data tersimpan</h2><p className="mt-1 text-xs text-emerald-800 dark:text-emerald-300">Sudah tampil di analitik untuk pengguna internal. Ajukan persetujuan agar dapat dipublikasikan.</p>{submitApprovalMutation.isError && <p className="mt-1 text-xs text-rose-800 dark:text-rose-300" role="alert">{errorMessage(submitApprovalMutation.error, "Gagal mengajukan persetujuan.")}</p>}</div></div>
            <div className="flex flex-wrap gap-2">
              {canSubmitApproval && uploadId && (approval === null || approval?.status === "draft") && (
                <Button
                  type="button"
                  className="gap-2 bg-emerald-700 hover:bg-emerald-800"
                  disabled={submitApprovalMutation.isPending}
                  onClick={() =>
                    submitApprovalMutation.mutate(
                      { uploadId },
                      {
                        onSuccess: () => {
                          setMessage("Unggahan diajukan untuk persetujuan.");
                          void uploadQuery.refetch();
                        }
                      }
                    )
                  }
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  {submitApprovalMutation.isPending ? "Mengajukan…" : "Ajukan persetujuan"}
                </Button>
              )}
              <Button type="button" variant="outline" className="gap-2" onClick={reset}><RefreshCw className="h-4 w-4" aria-hidden="true" />Unggah Berkas Baru</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {cancelled && (
        <Card className="border-slate-200 bg-slate-50 shadow-sm dark:border-slate-700 dark:bg-slate-800/60"><CardContent className="flex items-center justify-between gap-4 p-6"><p className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200"><X className="h-5 w-5" aria-hidden="true" />Unggahan dibatalkan.</p><Button type="button" variant="outline" onClick={reset}>Unggah Berkas Baru</Button></CardContent></Card>
      )}
      </div>
    </div>
  );
}
