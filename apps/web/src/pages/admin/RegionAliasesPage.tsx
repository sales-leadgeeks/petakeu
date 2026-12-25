import { useEffect, useState, type FormEvent } from "react";
import { Tags } from "lucide-react";

import { ApiHttpError } from "../../api/client";
import { Badge } from "../../components/ui/badge";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../../components/ui/QueryState";
import { useDeactivateRegionAlias, useRegionAliases, useUpdateRegionAlias } from "../../hooks/useRegionAliases";
import { useToast } from "../../hooks/useToast";
import { formatDateTime } from "../../lib/format";
import { useUrlFilters } from "../../lib/url-filters";

import type { RegionAlias } from "../../types/upload";

const SEARCH_DEBOUNCE_MS = 300;
const ALIAS_MAX_LENGTH = 200;

/** Server messages are Indonesian (409 "Alias sudah ada dalam cakupan ini", 400 length rules); transport errors get a fallback. */
export function aliasErrorText(error: unknown, fallback: string): string {
  if (error instanceof ApiHttpError) {
    if (error.status === 403) return "Anda tidak berwenang mengelola alias wilayah.";
    if (error.status === 404) return "Alias wilayah tidak ditemukan; muat ulang daftar.";
    return error.message || fallback;
  }
  return fallback;
}

function aliasKey(alias: RegionAlias): string {
  return alias.aliasId;
}

function regionLabel(alias: RegionAlias): string {
  return alias.regionName ?? alias.region?.name ?? alias.regionId;
}

function StatusBadge({ active }: { active: boolean }) {
  return active ? (
    <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" data-testid="alias-status">
      Aktif
    </Badge>
  ) : (
    <Badge variant="outline" className="border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300" data-testid="alias-status">
      Nonaktif
    </Badge>
  );
}

const SECONDARY_BUTTON =
  "rounded-full border border-slate-300 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800";
const PRIMARY_BUTTON = "rounded-full bg-emerald-700 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50";

export function RegionAliasesPage() {
  const { addToast } = useToast();
  const [{ q: query, inactive: showInactive }, setFilters] = useUrlFilters({
    q: { default: "" },
    inactive: { default: false }
  });
  // The input keeps the raw text; the URL receives the debounced, applied value.
  const [search, setSearch] = useState(query);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [rowError, setRowError] = useState<{ aliasId: string; message: string } | null>(null);
  const [pendingDeactivate, setPendingDeactivate] = useState<RegionAlias | null>(null);

  useEffect(() => {
    const handle = setTimeout(() => setFilters({ q: search.trim() }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [search, setFilters]);

  const aliasesQuery = useRegionAliases({ query: query || undefined, active: showInactive ? undefined : true });
  const update = useUpdateRegionAlias();
  const deactivate = useDeactivateRegionAlias();
  const aliases = aliasesQuery.data ?? [];

  /** 409 conflicts are row-specific and stay inline; everything else goes to a toast. */
  const reportError = (alias: RegionAlias, err: unknown, fallback: string) => {
    const message = aliasErrorText(err, fallback);
    if (err instanceof ApiHttpError && err.status === 409) {
      setRowError({ aliasId: aliasKey(alias), message });
    } else {
      addToast("error", message);
    }
  };

  const startEdit = (alias: RegionAlias) => {
    setRowError(null);
    setEditingId(aliasKey(alias));
    setDraft(alias.alias);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft("");
    setRowError(null);
  };

  const saveEdit = (event: FormEvent, alias: RegionAlias) => {
    event.preventDefault();
    const next = draft.trim();
    if (!next) {
      setRowError({ aliasId: aliasKey(alias), message: "Alias tidak boleh kosong." });
      return;
    }
    if (next === alias.alias) {
      cancelEdit();
      return;
    }
    setRowError(null);
    update.mutate(
      { aliasId: aliasKey(alias), input: { alias: next } },
      {
        onSuccess: () => {
          cancelEdit();
          addToast("success", `Alias "${next}" disimpan.`);
        },
        onError: (err) => reportError(alias, err, "Gagal menyimpan alias.")
      }
    );
  };

  const reactivate = (alias: RegionAlias) => {
    setRowError(null);
    update.mutate(
      { aliasId: aliasKey(alias), input: { active: true } },
      {
        onSuccess: () => addToast("success", `Alias "${alias.alias}" diaktifkan kembali.`),
        onError: (err) => reportError(alias, err, "Gagal mengaktifkan kembali alias.")
      }
    );
  };

  const confirmDeactivate = () => {
    if (!pendingDeactivate) return;
    const target = pendingDeactivate;
    setRowError(null);
    deactivate.mutate(aliasKey(target), {
      onSuccess: () => {
        setPendingDeactivate(null);
        addToast("success", `Alias "${target.alias}" dinonaktifkan.`);
      },
      onError: (err) => {
        setPendingDeactivate(null);
        reportError(target, err, "Gagal menonaktifkan alias.");
      }
    });
  };

  const busy = update.isPending || deactivate.isPending;

  return (
    <div className="mx-auto max-w-5xl pb-12">
      <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900" aria-labelledby="region-aliases-title">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Tags className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 id="region-aliases-title" className="text-xl font-bold text-slate-900 dark:text-slate-100">Alias nama wilayah</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Alias mencocokkan penulisan nama wilayah pada berkas impor dengan wilayah resmi. Alias nonaktif tidak dipakai saat impor.
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block flex-1 text-xs font-bold text-slate-700 dark:text-slate-200">
            Cari alias
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              maxLength={ALIAS_MAX_LENGTH}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700"
              placeholder="contoh: kab cilacap"
            />
          </label>
          <label className="flex items-center gap-2 pb-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <input type="checkbox" checked={showInactive} onChange={(event) => setFilters({ inactive: event.target.checked })} />
            Tampilkan nonaktif
          </label>
        </div>

        <div className="mt-5">
          <QueryState
            {...queryStateProps(aliasesQuery, aliases.length === 0)}
            error={aliasesQuery.isError ? new Error(aliasErrorText(aliasesQuery.error, "Periksa koneksi lalu coba lagi.")) : undefined}
            loadingLabel="Memuat alias wilayah…"
            errorTitle="Gagal memuat alias wilayah."
            emptyTitle={query ? "Tidak ada alias yang cocok." : "Belum ada alias wilayah."}
            emptyDescription={query ? undefined : "Alias dibuat dari halaman Unggah Data melalui tombol \"Simpan sebagai alias\"."}
          >
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel alias wilayah">
              <table className="stack-table w-full sm:min-w-[720px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-100/80 font-bold uppercase text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-3">Alias</th>
                    <th scope="col" className="px-4 py-3">Wilayah</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                    <th scope="col" className="px-4 py-3">Diperbarui</th>
                    <th scope="col" className="px-4 py-3">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 text-slate-700 dark:divide-slate-700 dark:text-slate-200">
                  {aliases.map((alias) => {
                    const id = aliasKey(alias);
                    const active = alias.active !== false;
                    const editing = editingId === id;
                    const error = rowError?.aliasId === id ? rowError.message : null;
                    return (
                      <tr key={id} data-testid="alias-row" data-alias-id={id}>
                        <th scope="row" className="break-all px-4 py-3 font-bold text-slate-900 dark:text-slate-100">
                          {editing ? (
                            <form id={`alias-edit-${id}`} onSubmit={(event) => saveEdit(event, alias)}>
                              <label className="sr-only" htmlFor={`alias-input-${id}`}>
                                Alias baru untuk {alias.alias}
                              </label>
                              <input
                                id={`alias-input-${id}`}
                                value={draft}
                                onChange={(event) => setDraft(event.target.value)}
                                maxLength={ALIAS_MAX_LENGTH}
                                autoFocus
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs font-normal outline-none focus:border-emerald-500 dark:border-slate-600"
                              />
                            </form>
                          ) : (
                            alias.alias
                          )}
                          {error && (
                            <p className="mt-1 text-[11px] font-normal text-rose-700 dark:text-rose-300" role="alert">
                              {error}
                            </p>
                          )}
                        </th>
                        <td data-label="Wilayah" className="px-4 py-3">{regionLabel(alias)}</td>
                        <td data-label="Status" className="px-4 py-3"><StatusBadge active={active} /></td>
                        <td data-label="Diperbarui" className="px-4 py-3">{formatDateTime(alias.updatedAt)}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-2">
                            {/* Distinct keys: React must not reuse the clicked "Ubah" button as the submit button,
                                or the click's default action would submit the edit form immediately. */}
                            {editing ? (
                              <>
                                <button key="save" type="submit" form={`alias-edit-${id}`} disabled={busy} className={PRIMARY_BUTTON}>
                                  {update.isPending ? "Menyimpan…" : "Simpan"}
                                </button>
                                <button key="cancel" type="button" onClick={cancelEdit} disabled={update.isPending} className={SECONDARY_BUTTON}>
                                  Batal
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  key="edit"
                                  type="button"
                                  onClick={() => startEdit(alias)}
                                  disabled={busy}
                                  aria-label={`Ubah alias ${alias.alias}`}
                                  className={SECONDARY_BUTTON}
                                >
                                  Ubah
                                </button>
                                {active ? (
                                  <button
                                    key="deactivate"
                                    type="button"
                                    onClick={() => setPendingDeactivate(alias)}
                                    disabled={busy}
                                    aria-label={`Nonaktifkan alias ${alias.alias}`}
                                    className="rounded-full border border-rose-300 px-3 py-1 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-700 dark:text-rose-300 dark:hover:bg-rose-950/40"
                                  >
                                    Nonaktifkan
                                  </button>
                                ) : (
                                  <button
                                    key="reactivate"
                                    type="button"
                                    onClick={() => reactivate(alias)}
                                    disabled={busy}
                                    aria-label={`Aktifkan kembali alias ${alias.alias}`}
                                    className={SECONDARY_BUTTON}
                                  >
                                    Aktifkan kembali
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </QueryState>
        </div>
      </section>
      <ConfirmDialog
        open={pendingDeactivate !== null}
        title={`Nonaktifkan alias "${pendingDeactivate?.alias ?? ""}"?`}
        description="Alias nonaktif tidak lagi dipakai untuk mencocokkan nama wilayah saat impor. Anda dapat mengaktifkannya kembali kapan saja."
        confirmLabel="Nonaktifkan"
        pending={deactivate.isPending}
        onConfirm={confirmDeactivate}
        onCancel={() => setPendingDeactivate(null)}
      />
    </div>
  );
}
