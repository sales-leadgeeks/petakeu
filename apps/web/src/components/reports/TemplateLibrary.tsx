import { useState } from "react";
import { FolderOpen, Trash2 } from "lucide-react";

import { ConfirmDialog } from "../ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../ui/QueryState";
import { formatDateTime } from "../../lib/format";

import type { ReportTemplateSummary } from "../../types/report-template";

export interface TemplateLibraryQuery {
  data?: ReportTemplateSummary[];
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  refetch?: () => unknown;
}

export interface TemplateLibraryProps {
  query: TemplateLibraryQuery;
  /** Id of the template currently loaded in the builder, highlighted in the list. */
  activeId?: string | null;
  onLoad: (template: ReportTemplateSummary) => void;
  /** Called after the user confirms; resolves once the delete settled (success or failure). */
  onDelete: (template: ReportTemplateSummary) => Promise<void> | void;
  deletePending?: boolean;
}

/** "Pustaka templat": the shared report-template list with load and confirmed delete. */
export function TemplateLibrary({ query, activeId, onLoad, onDelete, deletePending = false }: TemplateLibraryProps) {
  const [pendingDelete, setPendingDelete] = useState<ReportTemplateSummary | null>(null);
  const templates = query.data ?? [];

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await onDelete(pendingDelete);
    } finally {
      setPendingDelete(null);
    }
  };

  return (
    <section
      aria-labelledby="template-library-title"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <FolderOpen className="h-5 w-5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
        <h2 id="template-library-title" className="font-semibold text-slate-800 dark:text-slate-200">
          Pustaka templat
        </h2>
      </div>

      <QueryState
        {...queryStateProps(query, templates.length === 0)}
        compact
        loadingLabel="Memuat pustaka templat…"
        errorTitle="Gagal memuat pustaka templat."
        emptyTitle="Belum ada templat tersimpan."
      >
        <ul className="flex flex-col gap-2">
          {templates.map((template) => {
            const active = template.id === activeId;
            return (
              <li
                key={template.id}
                className={`rounded-lg border p-3 ${
                  active
                    ? "border-emerald-300 bg-emerald-50 dark:border-emerald-700/60 dark:bg-emerald-900/20"
                    : "border-slate-200 dark:border-slate-700"
                }`}
              >
                <p className="truncate text-sm font-semibold text-slate-800 dark:text-slate-200" title={template.name}>
                  {template.name}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Diperbarui {formatDateTime(template.updatedAt)}
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => onLoad(template)}
                    aria-label={`Muat templat ${template.name}`}
                    className="min-h-[36px] rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Muat
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(template)}
                    aria-label={`Hapus templat ${template.name}`}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:text-rose-300 dark:hover:bg-rose-900/30"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Hapus
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </QueryState>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Hapus templat?"
        description={pendingDelete ? `Templat "${pendingDelete.name}" akan dihapus untuk semua orang. Jadwal yang memakainya kembali ke isi standar.` : undefined}
        confirmLabel="Hapus templat"
        pending={deletePending}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}
