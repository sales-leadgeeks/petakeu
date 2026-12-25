import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Laptop } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { apiClient } from "../api/client";
import { NotificationPreferencesCard } from "../components/account/NotificationPreferencesCard";
import { TwoFactorCard } from "../components/account/TwoFactorCard";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { Notice, PASSWORD_HINT, PasswordField, TextField, primaryButtonClass, secondaryButtonClass } from "../components/ui/form";
import { useMe } from "../hooks/useMe";
import { useToast } from "../hooks/useToast";
import { getCredentials, signIn, signOut, useAuth, userChanged } from "../lib/auth";
import { formatDateTime } from "../lib/format";
import { ROLE_LABELS } from "../lib/labels";
import { describeDevice } from "../lib/user-agent";

const cardClass = "space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900";
const headingClass = "text-lg font-bold text-slate-900 dark:text-slate-100";

export function ProfilePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Profil & keamanan</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Identitas, kata sandi, dan perangkat yang memakai akun Anda.</p>
      </header>
      <IdentityCard />
      <PasswordCard />
      <TwoFactorCard className={cardClass} headingClass={headingClass} />
      <NotificationPreferencesCard className={cardClass} headingClass={headingClass} />
      <SessionsCard />
    </div>
  );
}

function IdentityCard() {
  const { user } = useAuth();
  const me = useMe();
  const { addToast } = useToast();
  const [name, setName] = useState(user?.name ?? "");
  const save = useMutation({
    mutationFn: apiClient.updateName,
    onSuccess: (updated) => {
      userChanged(updated);
      addToast("success", "Nama tersimpan");
    }
  });
  if (!user) return null;
  const scope = me.data?.scope;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(name.trim());
  };

  return (
    <section className={cardClass} aria-labelledby="profile-identity">
      <h2 id="profile-identity" className={headingClass}>Identitas</h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <Fact label="Email">{user.email}</Fact>
        <Fact label="Peran">{ROLE_LABELS[user.role]}</Fact>
        <Fact label="Wilayah">
          {!scope ? "Memuat…" : scope.unrestricted ? "Semua wilayah" : scope.regions.map((region) => region.name).join(", ") || "Tidak ada"}
        </Fact>
      </dl>
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <TextField label="Nama" autoComplete="name" required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <button type="submit" disabled={save.isPending || name.trim() === user.name || name.trim().length < 2} className={secondaryButtonClass}>
          {save.isPending ? "Menyimpan…" : "Simpan nama"}
        </button>
      </form>
      {save.isError && <Notice tone="error">{save.error.message}</Notice>}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="break-words font-semibold text-slate-900 dark:text-slate-100">{children}</dd>
    </div>
  );
}

function PasswordCard() {
  const me = useMe();
  if (!me.data?.signInThrough) return <OwnPasswordCard />;
  return (
    <section className={cardClass} aria-labelledby="profile-password">
      <h2 id="profile-password" className={headingClass}>Kata sandi</h2>
      <p className="text-sm text-slate-600 dark:text-slate-400">Anda masuk lewat {me.data.signInThrough}. Kata sandinya diatur di sana, bukan di Petakeu.</p>
    </section>
  );
}

function OwnPasswordCard() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const change = useMutation({
    mutationFn: async (input: { currentPassword: string; newPassword: string }) => {
      const { token } = await getCredentials();
      return signIn(() => apiClient.changePassword(input, token ?? ""));
    },
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      addToast("success", "Kata sandi diubah. Perangkat lain telah dikeluarkan");
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
    }
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    change.mutate({ currentPassword, newPassword });
  };

  return (
    <section className={cardClass} aria-labelledby="profile-password">
      <h2 id="profile-password" className={headingClass}>Kata sandi</h2>
      <form onSubmit={submit} className="space-y-4">
        {/* Lets password managers file the new password under the right account. */}
        <input type="text" name="username" autoComplete="username" value={user?.email ?? ""} readOnly hidden />
        <div className="grid gap-4 sm:grid-cols-2">
          <PasswordField label="Kata sandi saat ini" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
          <PasswordField label="Kata sandi baru" autoComplete="new-password" required minLength={12} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} hint={PASSWORD_HINT} />
        </div>
        {change.isError && <Notice tone="error">{change.error.message}</Notice>}
        <button type="submit" disabled={change.isPending} className={primaryButtonClass}>
          {change.isPending ? "Menyimpan…" : "Ubah kata sandi"}
        </button>
      </form>
    </section>
  );
}

function SessionsCard() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmAll, setConfirmAll] = useState(false);
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: apiClient.listSessions });
  const end = useMutation({
    mutationFn: apiClient.endSession,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["sessions"] })
  });
  const endAll = useMutation({
    mutationFn: async () => {
      const { token } = await getCredentials();
      await signOut(async () => {
        await apiClient.logoutEverywhere(token ?? "");
        navigate("/login", { replace: true });
      });
    },
    onError: () => setConfirmAll(false)
  });

  return (
    <section className={cardClass} aria-labelledby="profile-sessions">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="profile-sessions" className={headingClass}>Perangkat yang sedang masuk</h2>
        <button type="button" onClick={() => setConfirmAll(true)} className={secondaryButtonClass}>Keluar dari semua perangkat</button>
      </div>
      {sessions.isPending && <Notice tone="info">Memuat daftar perangkat…</Notice>}
      {sessions.isError && <Notice tone="error">{sessions.error.message}</Notice>}
      {end.isError && <Notice tone="error">{end.error.message}</Notice>}
      {endAll.isError && <Notice tone="error">{endAll.error.message}</Notice>}
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {sessions.data?.map((session) => {
          const device = describeDevice(session.userAgent);
          return (
            <li key={session.id} className="flex flex-wrap items-center gap-3 py-3" data-testid="session-row">
              <Laptop className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {device}
                  {session.current && (
                    <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">Perangkat ini</span>
                  )}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Terakhir aktif {formatDateTime(session.lastUsedAt)}
                  {session.ipAddress && ` · ${session.ipAddress}`}
                </p>
              </div>
              {!session.current && (
                <button type="button" onClick={() => end.mutate(session.id)} disabled={end.isPending} aria-label={`Keluarkan ${device}`} className={`${secondaryButtonClass} h-9 px-3`}>
                  Keluarkan
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={confirmAll}
        title="Keluar dari semua perangkat?"
        description="Semua sesi berakhir, termasuk di perangkat ini. Anda perlu masuk kembali."
        confirmLabel="Keluar dari semua"
        pending={endAll.isPending}
        onConfirm={() => endAll.mutate()}
        onCancel={() => setConfirmAll(false)}
      />
    </section>
  );
}
