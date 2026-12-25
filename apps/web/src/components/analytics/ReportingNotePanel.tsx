import { useState } from "react";

import { Button } from "../ui/button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { REPORTING_NOTE_MAX_LENGTH, useReportingNoteMutations } from "../../hooks/useReportingNote";

import { formatUpdatedAt } from "./analytics-utils";

import type { ReportingMatrixNote } from "../../types/analytics";

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Catatan gagal diproses.";
}

function NoteMeta({ note }: { note: ReportingMatrixNote }) {
  return (
    <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400" data-testid="reporting-note-meta">
      Diperbarui oleh {note.updatedBy ?? "—"} · {note.updatedAt ? formatUpdatedAt(note.updatedAt) : "—"}
    </p>
  );
}

/**
 * Cell note inside the reporting detail drawer. Operators and admins get an
 * editable textarea; everyone else sees the note read-only. The API is the
 * final role gate (PUT/DELETE answer 403 for viewers).
 */
export function ReportingNotePanel({
  regionId,
  period,
  note,
  canEdit
}: {
  regionId: string;
  period: string;
  note: ReportingMatrixNote | null;
  canEdit: boolean;
}) {
  const [draft, setDraft] = useState(note?.note ?? "");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { save, remove } = useReportingNoteMutations(regionId, period);
  const trimmed = draft.trim();
  const pending = save.isPending || remove.isPending;
  const error = save.error ?? remove.error;

  if (!canEdit) {
    return (
      <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-700" aria-label="Catatan pelaporan">
        <h3 className="text-xs font-extrabold text-slate-900 dark:text-slate-100">Catatan</h3>
        {note ? (
          <>
            <p className="mt-2 whitespace-pre-wrap text-xs text-slate-700 dark:text-slate-200" data-testid="reporting-note-text">{note.note}</p>
            <NoteMeta note={note} />
          </>
        ) : (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Belum ada catatan.</p>
        )}
      </section>
    );
  }

  return (
    <form
      className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"
      aria-label="Catatan pelaporan"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed) save.mutate(trimmed);
      }}
    >
      <label htmlFor="reporting-note" className="text-xs font-extrabold text-slate-900 dark:text-slate-100">Catatan</label>
      <textarea
        id="reporting-note"
        value={draft}
        maxLength={REPORTING_NOTE_MAX_LENGTH}
        rows={4}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="Mis. data tertunda karena keterlambatan rekonsiliasi"
        className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-emerald-500 dark:border-slate-700"
      />
      <p className="mt-1 text-right text-[10px] text-slate-600 dark:text-slate-300">{draft.length}/{REPORTING_NOTE_MAX_LENGTH}</p>
      {note && <NoteMeta note={note} />}
      {error && <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300" role="alert">{errorMessage(error)}</p>}
      {save.isSuccess && !pending && !error && <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300" role="status">Catatan tersimpan.</p>}
      <div className="mt-3 flex gap-2">
        <Button type="submit" size="sm" disabled={pending || !trimmed || trimmed === note?.note}>
          {save.isPending ? "Menyimpan…" : "Simpan"}
        </Button>
        {note && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => setConfirmOpen(true)}
          >
            {remove.isPending ? "Menghapus…" : "Hapus"}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Hapus catatan ini?"
        description="Catatan akan dihapus permanen."
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          remove.mutate(undefined, { onSuccess: () => setDraft("") });
        }}
      />
    </form>
  );
}
