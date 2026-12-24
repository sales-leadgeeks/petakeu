import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Bookmark, Trash2 } from "lucide-react";

import { ConfirmDialog } from "../ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../ui/QueryState";
import { hasMinimumRouteRole } from "../../config/routes";
import { useAuth } from "../../lib/auth";
import { useCreateSavedView, useDeleteSavedView, useSavedViews } from "../../hooks/useSavedViews";
import {
  SAVED_VIEW_NAME_MAX_LENGTH,
  SAVED_VIEW_PAGE_LABELS,
  pickSavedViewParams,
  savedViewHref
} from "../../lib/saved-views";

import type { SavedView, SavedViewPage } from "../../types/saved-view";

function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "status" in error && (error as { status?: unknown }).status === 409) {
    return "Nama tampilan sudah digunakan.";
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * "Tampilan tersimpan" dropdown: save the current page's URL filters under a
 * name, load any of the user's views (both pages), or delete one. Hidden for
 * the public role; the API scopes every call to the caller's own views.
 */
export function SavedViewsMenu({ page, isPublic }: { page: SavedViewPage; isPublic: boolean }) {
  const { role } = useAuth();
  const allowed = !isPublic && role !== "public" && hasMinimumRouteRole(role, "viewer");
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<SavedView | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const nameId = useId();
  const views = useSavedViews({ enabled: allowed });
  const createView = useCreateSavedView();
  const deleteView = useDeleteSavedView();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (confirmTarget) return;
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (confirmTarget) return;
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, confirmTarget]);

  if (!allowed) return null;

  const trimmed = name.trim();
  const saveCurrent = () => {
    if (!trimmed || trimmed.length > SAVED_VIEW_NAME_MAX_LENGTH) return;
    createView.mutate(
      { page, name: trimmed, params: pickSavedViewParams(page, location.search) },
      {
        onSuccess: () => {
          setName("");
          setNaming(false);
        }
      }
    );
  };

  const list = views.data ?? [];

  return (
    <div ref={containerRef} className="relative" data-testid="saved-views-menu">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-xs transition hover:bg-slate-50"
      >
        <Bookmark className="h-4 w-4 text-slate-500" aria-hidden="true" />
        <span>Tampilan tersimpan</span>
      </button>
      {open && (
        <div
          id={panelId}
          className="absolute right-0 z-[70] mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-xl"
        >
          {naming ? (
            <form
              aria-label="Simpan tampilan"
              onSubmit={(event) => {
                event.preventDefault();
                saveCurrent();
              }}
            >
              <label htmlFor={nameId} className="text-xs font-bold text-slate-700">Nama tampilan</label>
              <input
                id={nameId}
                value={name}
                maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
                onChange={(event) => setName(event.target.value)}
                autoFocus
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500"
              />
              <p className="mt-1 text-right text-[10px] text-slate-400">{name.length}/{SAVED_VIEW_NAME_MAX_LENGTH}</p>
              {createView.isError && (
                <p className="mt-1 text-xs text-rose-700" role="alert">{errorMessage(createView.error, "Tampilan gagal disimpan.")}</p>
              )}
              <div className="mt-2 flex justify-end gap-2">
                <button type="button" className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100" onClick={() => setNaming(false)}>
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={!trimmed || createView.isPending}
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {createView.isPending ? "Menyimpan…" : "Simpan"}
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                createView.reset();
                setNaming(true);
              }}
              className="w-full rounded-xl bg-emerald-50 px-3 py-2 text-left text-xs font-bold text-emerald-800 hover:bg-emerald-100"
            >
              Simpan tampilan ini
            </button>
          )}

          <div className="mt-3 border-t border-slate-100 pt-3">
            <QueryState
              {...queryStateProps(views, list.length === 0)}
              compact
              loadingLabel="Memuat tampilan…"
              errorTitle="Daftar tampilan gagal dimuat."
              emptyTitle="Belum ada tampilan tersimpan."
            >
              {null}
            </QueryState>
            {deleteView.isError && <p className="text-xs text-rose-700" role="alert">{errorMessage(deleteView.error, "Tampilan gagal dihapus.")}</p>}
            {list.length > 0 && (
              <ul className="max-h-64 space-y-1 overflow-y-auto" aria-label="Daftar tampilan tersimpan">
                {list.map((view) => (
                  <li key={view.id} className="flex items-center gap-1" data-testid="saved-view-item">
                    <button
                      type="button"
                      className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-50"
                      onClick={() => {
                        setOpen(false);
                        navigate(savedViewHref(view));
                      }}
                    >
                      <span className="block truncate font-semibold text-slate-800">{view.name}</span>
                      <span className="text-[10px] uppercase tracking-wider text-slate-400">{SAVED_VIEW_PAGE_LABELS[view.page]}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Hapus tampilan ${view.name}`}
                      disabled={deleteView.isPending}
                      onClick={() => setConfirmTarget(view)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmTarget !== null}
        title={`Hapus tampilan "${confirmTarget?.name ?? ""}"?`}
        description="Tampilan tersimpan akan dihapus permanen."
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => {
          if (confirmTarget) deleteView.mutate(confirmTarget.id);
          setConfirmTarget(null);
        }}
      />
    </div>
  );
}
