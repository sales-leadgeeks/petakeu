import { useQuery } from "@tanstack/react-query";
import { Copy, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { apiClient } from "../../api/client";
import { RegionAccessField, type RegionAccess } from "../../components/admin/RegionAccessField";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../../components/ui/QueryState";
import { SidePanel } from "../../components/ui/SidePanel";
import { Notice, TextField, inputClass, primaryButtonClass, secondaryButtonClass } from "../../components/ui/form";
import { useOpenInvites, useUserMutation, useUsers } from "../../hooks/useUsers";
import { useToast } from "../../hooks/useToast";
import { useAuth, type SignedInUser } from "../../lib/auth";
import { formatDateTime } from "../../lib/format";
import { ROLE_LABELS } from "../../lib/labels";
import { useUrlFilters } from "../../lib/url-filters";
import { cn } from "../../lib/utils";

import type { ScopeRegion } from "../../types/scope";
import type { LinkDelivery, ManagedUser, OpenInvite } from "../../types/user";

type AccountRole = SignedInUser["role"];

const ROLES: readonly { value: AccountRole; description: string }[] = [
  { value: "viewer", description: "Melihat semua angka, analitik, dan laporan" },
  { value: "operator", description: "Seperti pengamat, dan mengunggah serta mengoreksi data" },
  { value: "admin", description: "Akses penuh, termasuk persetujuan, aturan, dan pengguna" }
];

const cardClass = "rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900";
const cellClass = "px-3 py-3 align-top";
/** On small screens these columns move under the name. */
const wideOnly = "hidden md:table-cell";
const smallButtonClass = `${secondaryButtonClass} h-9 px-3 text-xs`;

function regionSummary(role: AccountRole, regions: readonly ScopeRegion[]): string {
  if (role === "admin" || regions.length === 0) return "Semua wilayah";
  const names = regions.slice(0, 2).map((region) => region.name).join(", ");
  return regions.length > 2 ? `${names}, +${regions.length - 2} lagi` : names;
}

/** A link nobody could e-mail, for the admin to pass on. */
interface PendingLink extends LinkDelivery {
  email: string;
  purpose: string;
}

export function UsersPage() {
  const users = useUsers();
  const invites = useOpenInvites();
  const { addToast } = useToast();
  const [{ q, peran, status }, setFilters] = useUrlFilters({ q: { default: "" }, peran: { default: "" }, status: { default: "" } });
  const [inviting, setInviting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [link, setLink] = useState<PendingLink | null>(null);

  const needle = q.trim().toLowerCase();
  const shown = (users.data ?? []).filter(
    (user) =>
      (!needle || user.name.toLowerCase().includes(needle) || user.email.includes(needle)) &&
      (!peran || user.role === peran) &&
      (!status || (status === "nonaktif") === user.disabled)
  );
  const editing = users.data?.find((user) => user.id === editingId);
  const unlimited = (users.data ?? []).filter((user) => user.role === "operator" && !user.disabled && user.regions.length === 0).length;

  const deliver = (delivery: LinkDelivery, email: string, purpose: string) => {
    if (delivery.sent) addToast("success", `${purpose} dikirim ke ${email}`);
    else setLink({ ...delivery, email, purpose });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Pengguna</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Siapa yang dapat masuk, perannya, dan wilayah yang dapat dikerjakannya.</p>
        </div>
        <button type="button" onClick={() => setInviting(true)} className={primaryButtonClass}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Undang pengguna
        </button>
      </header>

      {unlimited > 0 && (
        <Notice tone="info">{unlimited} operator dapat mengubah data semua wilayah. Buka &ldquo;Kelola&rdquo; untuk membatasi wilayah kerjanya.</Notice>
      )}

      <section className={cardClass} aria-label="Daftar pengguna">
        <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
          <input type="search" aria-label="Cari nama atau email" placeholder="Cari nama atau email…" value={q} onChange={(event) => setFilters({ q: event.target.value })} className={inputClass} />
          <select aria-label="Saring menurut peran" value={peran} onChange={(event) => setFilters({ peran: event.target.value })} className={inputClass}>
            <option value="">Semua peran</option>
            {ROLES.map(({ value }) => <option key={value} value={value}>{ROLE_LABELS[value]}</option>)}
          </select>
          <select aria-label="Saring menurut status" value={status} onChange={(event) => setFilters({ status: event.target.value })} className={inputClass}>
            <option value="">Semua status</option>
            <option value="aktif">Aktif</option>
            <option value="nonaktif">Nonaktif</option>
          </select>
        </div>
        <QueryState {...queryStateProps(users, shown.length === 0)} emptyTitle="Tidak ada pengguna yang cocok.">
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700 dark:text-slate-300">
              <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-700 dark:text-slate-400">
                <tr>
                  <th scope="col" className="px-3 py-2">Pengguna</th>
                  {["Peran", "Wilayah kerja", "Terakhir masuk"].map((title) => <th key={title} scope="col" className={`${wideOnly} px-3 py-2`}>{title}</th>)}
                  <th scope="col" className="px-3 py-2"><span className="sr-only">Tindakan</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {shown.map((user) => (
                  <tr key={user.id} data-testid="user-row" className={cn(user.disabled && "text-slate-500 dark:text-slate-500")}>
                    <th scope="row" className={`${cellClass} font-normal`}>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{user.name}</span>
                      {user.disabled && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-200">Nonaktif</span>}
                      {user.twoFactor && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">Dua langkah</span>}
                      {user.sso && <span className="ml-2 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-900 dark:bg-sky-900/40 dark:text-sky-200">SSO</span>}
                      <span className="block break-all text-xs text-slate-500 dark:text-slate-400">{user.email}</span>
                      <span className="mt-1 block text-xs text-slate-700 md:hidden dark:text-slate-300">{ROLE_LABELS[user.role]} · {regionSummary(user.role, user.regions)}</span>
                    </th>
                    <td className={`${wideOnly} ${cellClass}`}>{ROLE_LABELS[user.role]}</td>
                    <td className={`${wideOnly} ${cellClass}`}>{regionSummary(user.role, user.regions)}</td>
                    <td className={`${wideOnly} ${cellClass}`}>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "Belum pernah"}</td>
                    <td className={`${cellClass} text-right`}>
                      <button type="button" onClick={() => setEditingId(user.id)} aria-label={`Kelola ${user.name}`} className={smallButtonClass}>Kelola</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </QueryState>
      </section>

      <InviteList invites={invites.data} error={invites.error} onLink={deliver} />

      {inviting && <InvitePanel onClose={() => setInviting(false)} onLink={deliver} />}
      {editing && <UserPanel key={editing.id} user={editing} onClose={() => setEditingId(null)} onLink={deliver} />}
      {link?.link && <LinkPanel link={link} onClose={() => setLink(null)} />}
    </div>
  );
}

type OnLink = (delivery: LinkDelivery, email: string, purpose: string) => void;

function InviteList({ invites, error, onLink }: { invites: OpenInvite[] | undefined; error: Error | null; onLink: OnLink }) {
  const [cancelling, setCancelling] = useState<OpenInvite | null>(null);
  const renew = useUserMutation((invite: OpenInvite) => apiClient.renewInvite(invite.id));
  const cancel = useUserMutation((invite: OpenInvite) => apiClient.cancelInvite(invite.id));
  const failure = error ?? renew.error ?? cancel.error;
  if (!failure && !invites?.length) return null;

  return (
    <section className={cardClass} aria-labelledby="open-invites">
      <h2 id="open-invites" className="text-lg font-bold text-slate-900 dark:text-slate-100">Undangan yang belum diterima</h2>
      {failure && <div className="mt-3"><Notice tone="error">{failure.message}</Notice></div>}
      <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
        {invites?.map((invite) => (
          <li key={invite.id} data-testid="invite-row" className="flex flex-wrap items-center gap-3 py-3 text-sm text-slate-700 dark:text-slate-300">
            <div className="min-w-0 flex-1 basis-60">
              <p className="font-semibold text-slate-900 dark:text-slate-100">{invite.name}</p>
              <p className="break-all text-xs text-slate-500 dark:text-slate-400">
                {invite.email} · {ROLE_LABELS[invite.role]} · {regionSummary(invite.role, invite.regions)}
              </p>
              <p className={cn("text-xs", invite.expired ? "font-semibold text-amber-800 dark:text-amber-300" : "text-slate-500 dark:text-slate-400")}>
                {invite.expired ? "Kedaluwarsa" : "Berlaku sampai"} {formatDateTime(invite.expiresAt)} · diundang oleh {invite.invitedBy}
              </p>
            </div>
            <button
              type="button"
              disabled={renew.isPending}
              onClick={() => renew.mutate(invite, { onSuccess: (delivery) => onLink(delivery, invite.email, "Undangan baru") })}
              className={smallButtonClass}
            >
              Buat tautan baru
            </button>
            <button type="button" onClick={() => setCancelling(invite)} aria-label={`Batalkan undangan ${invite.name}`} className={smallButtonClass}>Batalkan</button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={cancelling !== null}
        title={`Batalkan undangan untuk ${cancelling?.name}?`}
        description="Tautan yang sudah dikirim tidak dapat dipakai lagi."
        confirmLabel="Batalkan undangan"
        cancelLabel="Kembali"
        pending={cancel.isPending}
        onConfirm={() => cancelling && cancel.mutate(cancelling, { onSettled: () => setCancelling(null) })}
        onCancel={() => setCancelling(null)}
      />
    </section>
  );
}

function RoleField({ value, onChange, disabled }: { value: AccountRole; onChange: (role: AccountRole) => void; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">Peran</legend>
      {ROLES.map((role) => (
        <label
          key={role.value}
          className={cn(
            "flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm",
            value === role.value ? "border-emerald-600 bg-emerald-50 dark:border-emerald-600 dark:bg-emerald-950/40" : "border-slate-200 dark:border-slate-700",
            disabled && "cursor-not-allowed opacity-60"
          )}
        >
          <input type="radio" name="role" className="mt-1" checked={value === role.value} onChange={() => onChange(role.value)} />
          <span>
            <span className="block font-semibold text-slate-900 dark:text-slate-100">{ROLE_LABELS[role.value]}</span>
            <span className="text-xs text-slate-600 dark:text-slate-400">{role.description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const ids = (access: RegionAccess) => (access ?? []).map((region) => region.regionId);

function InvitePanel({ onClose, onLink }: { onClose: () => void; onLink: OnLink }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<AccountRole>("operator");
  const [access, setAccess] = useState<RegionAccess>([]);
  const invite = useUserMutation(apiClient.inviteUser);
  const regionsMissing = role !== "admin" && access !== null && access.length === 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (regionsMissing) return;
    invite.mutate(
      { email: email.trim(), name: name.trim(), role, regionIds: role === "admin" ? [] : ids(access) },
      {
        onSuccess: (delivery) => {
          onClose();
          onLink(delivery, email.trim(), "Undangan");
        }
      }
    );
  };

  return (
    <SidePanel title="Undang pengguna" onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <TextField label="Nama lengkap" required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        <TextField label="Email" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
        <RoleField value={role} onChange={setRole} />
        {role !== "admin" && <RegionAccessField value={access} onChange={setAccess} />}
        {invite.isError && <Notice tone="error">{invite.error.message}</Notice>}
        <button type="submit" disabled={invite.isPending || regionsMissing} className={`${primaryButtonClass} w-full`}>
          {invite.isPending ? "Mengundang…" : "Kirim undangan"}
        </button>
      </form>
    </SidePanel>
  );
}

function UserPanel({ user, onClose, onLink }: { user: ManagedUser; onClose: () => void; onLink: OnLink }) {
  const { user: me } = useAuth();
  const { addToast } = useToast();
  const [role, setRole] = useState(user.role);
  const [email, setEmail] = useState(user.email);
  const [access, setAccess] = useState<RegionAccess>(user.regions.length === 0 ? null : user.regions);
  const [confirming, setConfirming] = useState<"disable" | "sessions" | "two-factor" | null>(null);
  const save = useUserMutation(async () => {
    const regionsChanged = ids(access).sort().join() !== ids(user.regions).sort().join();
    // Regions first: a new operator must not work without limits for a moment.
    if (role !== "admin" && regionsChanged) await apiClient.setUserRegions({ id: user.id, regionIds: ids(access) });
    const newEmail = email.trim().toLowerCase();
    if (role !== user.role || newEmail !== user.email) {
      await apiClient.updateUser({ id: user.id, ...(role !== user.role ? { role } : {}), ...(newEmail !== user.email ? { email: newEmail } : {}) });
    }
  });
  const setDisabled = useUserMutation((disabled: boolean) => apiClient.updateUser({ id: user.id, disabled }));
  const reset = useUserMutation(() => apiClient.resetUserPassword(user.id));
  const endSessions = useUserMutation(() => apiClient.endUserSessions(user.id));
  const resetTwoFactor = useUserMutation(() => apiClient.resetUserTwoFactor(user.id));
  const options = useQuery({ queryKey: ["auth-options"], queryFn: apiClient.getAuthOptions, staleTime: Infinity });
  const ownAccount = user.id === me?.id;
  const regionsMissing = role !== "admin" && access !== null && access.length === 0;
  const failure = save.error ?? setDisabled.error ?? reset.error ?? endSessions.error ?? resetTwoFactor.error;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(undefined, {
      onSuccess: () => {
        addToast("success", `Akses ${user.name} tersimpan`);
        onClose();
      }
    });
  };

  return (
    <>
      <SidePanel title={user.name} description={user.email} open={confirming === null} onClose={onClose}>
        {failure && <Notice tone="error">{failure.message}</Notice>}
        {user.sso && options.data?.sso?.decidesAccess && (
          <Notice tone="info">Peran atau wilayah pengguna ini berasal dari {options.data.sso.label}. Perubahan di sini berlaku sampai ia masuk lagi lewat sana.</Notice>
        )}
        <form onSubmit={submit} className="space-y-5">
          {!ownAccount && <TextField label="Email" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} hint="Dipakai untuk masuk. Alamat lama dan baru diberi tahu bila diubah." />}
          <RoleField value={role} onChange={setRole} disabled={ownAccount} />
          {ownAccount && <p className="text-xs text-slate-500 dark:text-slate-400">Email dan peran akun sendiri hanya dapat diubah oleh admin lain. Kata sandi Anda ada di halaman Profil & keamanan.</p>}
          {role !== "admin" && <RegionAccessField value={access} onChange={setAccess} />}
          {!ownAccount && (
            <button type="submit" disabled={save.isPending || regionsMissing} className={`${primaryButtonClass} w-full`}>
              {save.isPending ? "Menyimpan…" : "Simpan akses"}
            </button>
          )}
        </form>
        <div className="space-y-2 border-t border-slate-200 pt-5 dark:border-slate-700">
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Akun</h3>
          <div className="flex flex-wrap gap-2">
            {!ownAccount && <button type="button" disabled={reset.isPending || user.disabled} onClick={() => reset.mutate(undefined, { onSuccess: (delivery) => onLink(delivery, user.email, "Tautan kata sandi") })} className={smallButtonClass}>
              Atur ulang kata sandi
            </button>}
            <button type="button" disabled={user.activeSessions === 0} onClick={() => setConfirming("sessions")} className={smallButtonClass}>
              Akhiri {user.activeSessions} sesi
            </button>
            {user.twoFactor && !ownAccount && (
              <button type="button" onClick={() => setConfirming("two-factor")} className={smallButtonClass}>Atur ulang dua langkah</button>
            )}
            {!ownAccount && (
              <button type="button" disabled={setDisabled.isPending} onClick={() => (user.disabled ? setDisabled.mutate(false) : setConfirming("disable"))} className={smallButtonClass}>
                {user.disabled ? "Aktifkan kembali" : "Nonaktifkan akun"}
              </button>
            )}
          </div>
        </div>
      </SidePanel>
      <ConfirmDialog
        open={confirming === "disable"}
        title={`Nonaktifkan ${user.name}?`}
        description="Pengguna langsung dikeluarkan dan tidak dapat masuk lagi. Riwayat pekerjaannya tetap tersimpan, dan akun dapat diaktifkan kembali."
        confirmLabel="Nonaktifkan"
        pending={setDisabled.isPending}
        onConfirm={() => setDisabled.mutate(true, { onSettled: () => setConfirming(null) })}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "two-factor"}
        title={`Atur ulang autentikasi dua langkah ${user.name}?`}
        description="Untuk pengguna yang kehilangan aplikasi autentikator dan kode pemulihannya. Pastikan permintaan benar dari orangnya. Semua sesinya berakhir, dan ia dapat masuk hanya dengan kata sandi sampai mengaktifkannya lagi."
        confirmLabel="Atur ulang"
        pending={resetTwoFactor.isPending}
        onConfirm={() => resetTwoFactor.mutate(undefined, { onSettled: () => setConfirming(null) })}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "sessions"}
        title={`Akhiri semua sesi ${user.name}?`}
        description="Pengguna harus masuk kembali di setiap perangkat."
        confirmLabel="Akhiri sesi"
        pending={endSessions.isPending}
        onConfirm={() => endSessions.mutate(undefined, { onSettled: () => setConfirming(null) })}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}

function LinkPanel({ link, onClose }: { link: PendingLink; onClose: () => void }) {
  const { addToast } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.link ?? "");
      addToast("success", "Tautan disalin");
    } catch {
      addToast("error", "Tautan tidak dapat disalin otomatis. Pilih teksnya lalu salin");
    }
  };
  return (
    <SidePanel title={`${link.purpose} siap dibagikan`} description={link.email} onClose={onClose}>
      <Notice tone="info">Email belum dapat dikirim dari sistem ini. Sampaikan tautan berikut langsung kepada penggunanya melalui saluran yang aman. Tautan hanya dapat dipakai sekali dan tidak akan ditampilkan lagi.</Notice>
      <TextField label="Tautan" readOnly value={link.link ?? ""} onFocus={(event) => event.target.select()} />
      <button type="button" onClick={() => void copy()} className={primaryButtonClass}>
        <Copy className="h-4 w-4" aria-hidden="true" />
        Salin tautan
      </button>
    </SidePanel>
  );
}
