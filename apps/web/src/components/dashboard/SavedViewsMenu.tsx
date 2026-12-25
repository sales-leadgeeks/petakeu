import * as Popover from "@radix-ui/react-popover";
import { Bookmark, Pencil, Trash2, Users } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { hasMinimumRouteRole } from "../../config/routes";
import { useCreateSavedView, useDeleteSavedView, useSavedViews, useUpdateSavedView } from "../../hooks/useSavedViews";
import { useAuth } from "../../lib/auth";
import { SAVED_VIEW_NAME_MAX_LENGTH, SAVED_VIEW_PAGE_LABELS, pickSavedViewParams, savedViewHref } from "../../lib/saved-views";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../ui/QueryState";

import type { SavedView, SavedViewPage } from "../../types/saved-view";

const iconButtonClass =
  "shrink-0 rounded-lg p-2 text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 dark:text-slate-400";

/**
 * "Tampilan tersimpan": saves the filters of this page under a name, and opens
 * any view (of both pages) that is one's own or shared with the team.
 */
export function SavedViewsMenu({ page, isPublic }: { page: SavedViewPage; isPublic: boolean }) {
  const { role } = useAuth();
  const allowed = !isPublic && role !== "public" && hasMinimumRouteRole(role, "viewer");
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SavedView | "new" | null>(null);
  const [deleting, setDeleting] = useState<SavedView | null>(null);
  const views = useSavedViews({ enabled: allowed });
  const deleteView = useDeleteSavedView();
  if (!allowed) return null;

  const list = views.data ?? [];
  // Answering the question about deleting one is not leaving the menu, also when it is told of the click after the answer.
  const stayOpen = (event: Event) => {
    const target = (event as CustomEvent<{ originalEvent?: Event } | null>).detail?.originalEvent?.target;
    if (deleting || (target instanceof Element && target.closest('[role="alertdialog"]'))) event.preventDefault();
  };
  return (
    <div className="relative" data-testid="saved-views-menu">
      <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setEditing(null); }}>
        <Popover.Trigger className="flex items-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-xs transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">
          <Bookmark className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          Tampilan tersimpan
        </Popover.Trigger>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={8}
          onInteractOutside={stayOpen}
          onEscapeKeyDown={stayOpen}
          aria-label="Tampilan tersimpan"
          className="z-[70] w-[min(20rem,calc(100vw-1rem))] rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-xl outline-none dark:border-slate-700 dark:bg-slate-900"
        >
          {editing ? (
            <ViewForm key={editing === "new" ? "new" : editing.id} page={page} view={editing === "new" ? null : editing} onDone={() => setEditing(null)} />
          ) : (
            <button
              type="button"
              onClick={() => setEditing("new")}
              className="w-full rounded-xl bg-emerald-50 px-3 py-2.5 text-left text-xs font-bold text-emerald-800 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
            >
              Simpan tampilan ini
            </button>
          )}
          <div className="mt-3 border-t border-slate-100 pt-2 dark:border-slate-800">
            {deleteView.isError && <p className="py-1 text-xs text-rose-700 dark:text-rose-300" role="alert">{deleteView.error.message}</p>}
            <QueryState {...queryStateProps(views, list.length === 0)} compact loadingLabel="Memuat tampilan…" errorTitle="Daftar tampilan gagal dimuat." emptyTitle="Belum ada tampilan tersimpan.">
              <ul className="max-h-64 space-y-0.5 overflow-y-auto" aria-label="Daftar tampilan tersimpan">
                {list.map((view) => (
                  <li key={view.id} className="flex items-center" data-testid="saved-view-item">
                    <button
                      type="button"
                      className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 dark:hover:bg-slate-800"
                      onClick={() => {
                        setOpen(false);
                        navigate(savedViewHref(view));
                      }}
                    >
                      <span className="block truncate font-semibold text-slate-800 dark:text-slate-100" title={view.name}>{view.name}</span>
                      <span className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {SAVED_VIEW_PAGE_LABELS[view.page]}
                        {view.visibility === "team" && (
                          <>
                            <span aria-hidden="true">·</span>
                            <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">Tim{view.owner.name ? `, oleh ${view.owner.name}` : ""}</span>
                          </>
                        )}
                      </span>
                    </button>
                    {view.editable && (
                      <>
                        <button type="button" aria-label={`Ubah tampilan ${view.name}`} onClick={() => setEditing(view)} className={`${iconButtonClass} hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100`}>
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button type="button" aria-label={`Hapus tampilan ${view.name}`} disabled={deleteView.isPending} onClick={() => setDeleting(view)} className={`${iconButtonClass} hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50 dark:hover:text-rose-300`}>
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </QueryState>
          </div>
        </Popover.Content>
      </Popover.Root>
      <ConfirmDialog
        open={deleting !== null}
        title={`Hapus tampilan "${deleting?.name ?? ""}"?`}
        description={deleting?.visibility === "team" ? "Tampilan ini hilang untuk seluruh tim." : "Tampilan ini dihapus permanen."}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) deleteView.mutate(deleting.id);
          setDeleting(null);
        }}
      />
    </div>
  );
}

/** Names the current filters, or changes a view that exists. */
function ViewForm({ page, view, onDone }: { page: SavedViewPage; view: SavedView | null; onDone: () => void }) {
  const { search } = useLocation();
  const [name, setName] = useState(view?.name ?? "");
  const [shared, setShared] = useState(view?.visibility === "team");
  const [replaceFilters, setReplaceFilters] = useState(false);
  const [nameId, hintId] = [useId(), useId()];
  const [create, update] = [useCreateSavedView(), useUpdateSavedView()];
  const { isPending, error } = view ? update : create;
  const visibility = shared ? "team" : "private";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const params = pickSavedViewParams(page, search);
    if (view) update.mutate({ id: view.id, change: { name: name.trim(), visibility, ...(replaceFilters ? { params } : {}) } }, { onSuccess: onDone });
    else create.mutate({ page, name: name.trim(), params, visibility }, { onSuccess: onDone });
  };
  const checkboxClass = "flex min-h-9 items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300";
  return (
    <form aria-label={view ? "Ubah tampilan" : "Simpan tampilan"} onSubmit={submit} className="space-y-1">
      <label htmlFor={nameId} className="text-xs font-bold text-slate-700 dark:text-slate-300">Nama tampilan</label>
      <input
        id={nameId}
        value={name}
        required
        maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
        onChange={(event) => setName(event.target.value)}
        autoFocus
        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
      />
      {view?.page === page && (
        <label className={checkboxClass}>
          <input type="checkbox" checked={replaceFilters} onChange={(event) => setReplaceFilters(event.target.checked)} className="h-4 w-4 accent-emerald-700" />
          Ganti filternya dengan yang terbuka sekarang
        </label>
      )}
      <label className={checkboxClass}>
        <input type="checkbox" checked={shared} onChange={(event) => setShared(event.target.checked)} aria-describedby={shared ? hintId : undefined} className="h-4 w-4 accent-emerald-700" />
        Bagikan ke tim
      </label>
      {shared && <p id={hintId} className="text-xs text-slate-500 dark:text-slate-400">Terlihat oleh semua pengguna yang boleh melihat wilayah di dalamnya.</p>}
      {error && <p className="text-xs text-rose-700 dark:text-rose-300" role="alert">{error.message}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onDone} className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">Batal</button>
        <button type="submit" disabled={!name.trim() || isPending} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
          {isPending ? "Menyimpan…" : "Simpan"}
        </button>
      </div>
    </form>
  );
}
