import { useState, type FormEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ClipboardCheck, Lock, LockOpen, X } from "lucide-react";

import { formatPeriod } from "../../components/analytics/analytics-utils";
import { UploadContents } from "../../components/upload/UploadContents";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Term } from "../../components/ui/Term";
import { QueryState, queryStateProps } from "../../components/ui/QueryState";
import { useApprovalActions, useApprovals, usePeriodLockActions, usePeriodLocks } from "../../hooks/useApprovals";
import { formatDateTime } from "../../lib/format";
import { APPROVAL_STATUS_LABELS } from "../../lib/labels";
import { useToast } from "../../hooks/useToast";
import { useUrlFilters, type UrlFilterSpec } from "../../lib/url-filters";

import type { ApprovalStatus, ApprovalWorkflowListItem } from "../../types/approval";

const PAGE_SIZE = 25;

const FILTER_TABS: ReadonlyArray<{ value: ApprovalStatus | "all"; label: string }> = [
  { value: "all", label: "Semua" },
  { value: "under_review", label: "Dalam Tinjauan" },
  { value: "approved", label: "Disetujui" },
  { value: "published", label: "Dipublikasikan" }
];

type ApprovalFilters = { status: ApprovalStatus | "all"; page: number };

const APPROVAL_FILTER_SPEC: UrlFilterSpec<ApprovalFilters> = {
  status: {
    default: "all",
    parse: (raw) => (FILTER_TABS.some((tab) => tab.value === raw) ? (raw as ApprovalStatus | "all") : null)
  },
  page: {
    default: 1,
    parse: (raw) => {
      const parsed = Number(raw);
      return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
    }
  }
};

const STATUS_CLASSES: Record<ApprovalStatus, string> = {
  draft: "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200",
  under_review: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  approved: "border-cyan-200 bg-cyan-50 text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300",
  published: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
};

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function ReviewDialog({
  workflow,
  onClose
}: {
  workflow: ApprovalWorkflowListItem;
  onClose: () => void;
}) {
  const [notes, setNotes] = useState(workflow.reviewNotes ?? "");
  const { addToast } = useToast();
  const { review, approve } = useApprovalActions();
  const busy = review.isPending || approve.isPending;

  const runApprove = async () => {
    try {
      // The server requires a review before approval; the review also stores the notes.
      await review.mutateAsync({ workflowId: workflow.id, notes: notes.trim() || undefined });
      await approve.mutateAsync(workflow.id);
      addToast("success", "Unggahan disetujui.");
      onClose();
    } catch (err) {
      addToast("error", errorText(err, "Unggahan tidak dapat disetujui."));
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9998] bg-slate-900/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[9999] max-h-[92vh] w-[min(94vw,760px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-3">
            <div>
              <Dialog.Title className="text-lg font-bold text-slate-900 dark:text-slate-100">Tinjau unggahan</Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {workflow.upload.filename ?? workflow.uploadId} · Periode {formatPeriod(workflow.period)}
              </Dialog.Description>
            </div>
            <Dialog.Close className="rounded-full p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800" aria-label="Tutup dialog">
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>
          <div className="mt-4">
            <UploadContents uploadId={workflow.uploadId} />
          </div>
          {workflow.ownUpload && (
            <p role="note" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Anda mengunggah atau mengajukan berkas ini, jadi admin lain yang memeriksa dan menyetujuinya.
            </p>
          )}
          {!workflow.ownUpload && (
          <label className="mt-4 block text-xs font-bold text-slate-700 dark:text-slate-200">
            Catatan tinjauan
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={4000}
              rows={2}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700"
              placeholder="Opsional: hasil pemeriksaan data"
            />
          </label>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Dialog.Close className="rounded-full border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800">Batal</Dialog.Close>
            {!workflow.ownUpload && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runApprove()}
                className="rounded-full bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {busy ? "Memproses…" : "Setujui"}
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PeriodLocksPanel() {
  const locksQuery = usePeriodLocks();
  const { lock, unlock } = usePeriodLockActions();
  const [period, setPeriod] = useState("");
  const [reason, setReason] = useState("");
  const [confirmLock, setConfirmLock] = useState(false);
  const [confirmUnlock, setConfirmUnlock] = useState<string | null>(null);
  const { addToast } = useToast();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!period) return;
    setConfirmLock(true);
  };

  const runLock = () => {
    lock.mutate(
      { period, reason: reason.trim() || undefined },
      {
        onSuccess: () => {
          addToast("success", `Periode ${formatPeriod(period)} dikunci.`);
          setPeriod("");
          setReason("");
          setConfirmLock(false);
        },
        onError: (error) => {
          addToast("error", errorText(error, "Periode tidak dapat dikunci."));
          setConfirmLock(false);
        }
      }
    );
  };

  const runUnlock = () => {
    if (!confirmUnlock) return;
    const target = confirmUnlock;
    unlock.mutate(
      { period: target },
      {
        onSuccess: () => {
          addToast("success", `Kunci periode ${formatPeriod(target)} dibuka.`);
          setConfirmUnlock(null);
        },
        onError: (error) => {
          addToast("error", errorText(error, "Kunci periode tidak dapat dibuka."));
          setConfirmUnlock(null);
        }
      }
    );
  };

  return (
    <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900" aria-labelledby="period-locks-title">
      <h2 id="period-locks-title" className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
        <Lock className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />
        Kunci periode
        <Term id="kunci-periode" />
      </h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Periode terkunci menolak unggahan dan perubahan target. Laporan tetap dapat dibuat.</p>

      <div className="mt-4">
        <QueryState
          {...queryStateProps(locksQuery, !locksQuery.data?.length)}
          compact
          loadingLabel="Memuat daftar kunci…"
          errorTitle="Gagal memuat daftar kunci."
          emptyTitle="Belum ada periode terkunci."
        >
          <ul className="space-y-2" aria-label="Periode terkunci">
            {(locksQuery.data ?? []).map((item) => (
              <li key={item.period} className="flex items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/60 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/40">
                <div>
                  <p className="font-bold text-amber-900 dark:text-amber-200">{formatPeriod(item.period)}</p>
                  <p className="text-amber-800 dark:text-amber-300">{item.reason || "Tanpa alasan"}</p>
                  <p className="text-[10px] text-amber-700 dark:text-amber-300">oleh {item.lockedBy} · {formatDateTime(item.lockedAt)}</p>
                </div>
                <button
                  type="button"
                  disabled={unlock.isPending}
                  onClick={() => setConfirmUnlock(item.period)}
                  aria-label={`Buka kunci periode ${formatPeriod(item.period)}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300 bg-white px-3 py-1 font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-900/50"
                >
                  <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Buka kunci
                </button>
              </li>
            ))}
          </ul>
        </QueryState>
      </div>

      <form onSubmit={submit} className="mt-5 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
        <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
          Periode
          <input
            type="month"
            required
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700"
          />
        </label>
        <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
          Alasan
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
            rows={2}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700"
            placeholder="Contoh: tutup buku semester"
          />
        </label>
        <button
          type="submit"
          disabled={!period || lock.isPending}
          className="inline-flex items-center gap-2 rounded-full bg-amber-700 px-4 py-2 text-xs font-bold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          {lock.isPending ? "Mengunci…" : "Kunci periode"}
        </button>
      </form>

      <ConfirmDialog
        open={confirmLock}
        title={`Kunci periode ${period ? formatPeriod(period) : ""}?`}
        description="Periode terkunci menolak unggahan dan perubahan target. Laporan tetap dapat dibuat."
        confirmLabel="Kunci periode"
        destructive={false}
        pending={lock.isPending}
        onConfirm={runLock}
        onCancel={() => setConfirmLock(false)}
      />
      <ConfirmDialog
        open={confirmUnlock !== null}
        title={`Buka kunci periode ${confirmUnlock ? formatPeriod(confirmUnlock) : ""}?`}
        description="Unggahan dan perubahan target untuk periode ini akan diterima kembali."
        confirmLabel="Buka kunci"
        pending={unlock.isPending}
        onConfirm={runUnlock}
        onCancel={() => setConfirmUnlock(null)}
      />
    </section>
  );
}

export function ApprovalsPage() {
  const [{ status: statusFilter, page }, setFilters] = useUrlFilters(APPROVAL_FILTER_SPEC);
  const [reviewing, setReviewing] = useState<ApprovalWorkflowListItem | null>(null);
  const [confirmPublish, setConfirmPublish] = useState<string | null>(null);
  const { addToast } = useToast();
  const approvalsQuery = useApprovals({
    status: statusFilter === "all" ? undefined : statusFilter,
    page,
    pageSize: PAGE_SIZE
  });
  const { submit, publish } = useApprovalActions();
  const total = approvalsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const items = approvalsQuery.data?.data;

  const runSubmit = (uploadId: string) => {
    submit.mutate(
      { uploadId },
      {
        onSuccess: () => addToast("success", "Unggahan diajukan untuk ditinjau."),
        onError: (error) => addToast("error", errorText(error, "Unggahan tidak dapat diajukan."))
      }
    );
  };

  const runPublish = () => {
    if (!confirmPublish) return;
    publish.mutate(confirmPublish, {
      onSuccess: () => {
        addToast("success", "Unggahan diterbitkan.");
        setConfirmPublish(null);
      },
      onError: (error) => {
        addToast("error", errorText(error, "Unggahan tidak dapat diterbitkan."));
        setConfirmPublish(null);
      }
    });
  };

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 pb-12 min-[1500px]:grid-cols-[minmax(0,1fr)_320px]">
      <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900" aria-labelledby="approvals-title">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 id="approvals-title" className="text-xl font-bold text-slate-900 dark:text-slate-100">Persetujuan unggahan</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">Tinjau, setujui, lalu publikasikan data unggahan sebelum dipakai resmi.</p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Filter status persetujuan">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab.value}
              onClick={() => setFilters({ status: tab.value, page: 1 })}
              className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                statusFilter === tab.value ? "border-emerald-600 bg-emerald-700 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="mt-4">
          <QueryState
            {...queryStateProps(approvalsQuery, items?.length === 0)}
            loadingLabel="Memuat antrean persetujuan…"
            errorTitle="Gagal memuat antrean persetujuan."
            emptyTitle="Tidak ada unggahan pada filter ini."
          >
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel antrean persetujuan">
              <table className="stack-table w-full sm:min-w-[600px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-100/80 font-bold uppercase text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-3">Unggahan</th>
                    <th scope="col" className="px-4 py-3">Periode</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                    <th scope="col" className="px-4 py-3">Diajukan oleh/pada</th>
                    <th scope="col" className="px-4 py-3">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 text-slate-700 dark:divide-slate-700 dark:text-slate-200">
                  {(items ?? []).map((item) => (
                    <tr key={item.id} data-testid="approval-row" data-status={item.status}>
                      <th scope="row" className="px-4 py-3 font-bold text-slate-900 dark:text-slate-100">
                        {item.upload.filename ?? item.uploadId}
                        <span className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          {item.upload.rowCount === null ? "—" : `${item.upload.rowCount} baris`}
                          {item.upload.createdBy && ` · diunggah oleh ${item.upload.createdBy}`}
                        </span>
                      </th>
                      <td data-label="Periode" className="px-4 py-3">{item.period ? formatPeriod(item.period) : "—"}</td>
                      <td data-label="Status" className="px-4 py-3">
                        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${STATUS_CLASSES[item.status]}`}>
                          {APPROVAL_STATUS_LABELS[item.status]}
                        </span>
                      </td>
                      <td data-label="Diajukan" className="px-4 py-3">
                        {item.submittedByName ?? "—"}
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">{formatDateTime(item.submittedAt)}</span>
                      </td>
                      <td className="px-4 py-3">
                        {item.status === "draft" && (
                          <button
                            type="button"
                            disabled={submit.isPending}
                            onClick={() => runSubmit(item.uploadId)}
                            className="rounded-full border border-slate-300 bg-white px-3 py-1 font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                          >
                            Ajukan
                          </button>
                        )}
                        {item.status === "under_review" && (
                          <button
                            type="button"
                            onClick={() => setReviewing(item)}
                            className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/50"
                          >
                            Tinjau
                          </button>
                        )}
                        {item.status === "approved" && (
                          <button
                            type="button"
                            disabled={publish.isPending}
                            onClick={() => setConfirmPublish(item.id)}
                            className="rounded-full bg-emerald-700 px-3 py-1 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            Publikasikan
                          </button>
                        )}
                        {item.status === "published" && <span className="text-slate-400">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </QueryState>
        </div>

        {total > PAGE_SIZE && (
          <div className="mt-3 flex items-center justify-end gap-2 text-xs">
            <button type="button" disabled={page <= 1} onClick={() => setFilters({ page: page - 1 })} className="rounded-full border border-slate-200 px-3 py-1 font-bold disabled:opacity-50 dark:border-slate-700">
              Sebelumnya
            </button>
            <span className="font-bold text-slate-600 dark:text-slate-300">Halaman {page} / {totalPages}</span>
            <button type="button" disabled={page >= totalPages} onClick={() => setFilters({ page: page + 1 })} className="rounded-full border border-slate-200 px-3 py-1 font-bold disabled:opacity-50 dark:border-slate-700">
              Berikutnya
            </button>
          </div>
        )}
      </section>

      <PeriodLocksPanel />

      <ConfirmDialog
        open={confirmPublish !== null}
        title="Terbitkan data unggahan ini?"
        description="Data yang diterbitkan dipakai sebagai data resmi pada peta, analitik, dan laporan."
        confirmLabel="Terbitkan"
        pending={publish.isPending}
        onConfirm={runPublish}
        onCancel={() => setConfirmPublish(null)}
      />

      {reviewing && <ReviewDialog workflow={reviewing} onClose={() => setReviewing(null)} />}
    </div>
  );
}
