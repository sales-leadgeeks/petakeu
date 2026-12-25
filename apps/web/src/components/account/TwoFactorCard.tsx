import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { apiClient } from "../../api/client";
import { useToast } from "../../hooks/useToast";
import { Notice, PasswordField, TextField, primaryButtonClass, secondaryButtonClass } from "../ui/form";

import { RecoveryCodes } from "./RecoveryCodes";
import { TwoFactorSetupGuide } from "./TwoFactorSetupGuide";

import type { TwoFactorStatus } from "../../types/account";

const statusKey = ["two-factor"];

type Stage = "password" | "disable" | "renew" | null;

/** Second factor of the own account, on the profile page. */
export function TwoFactorCard({ className, headingClass }: { className: string; headingClass: string }) {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [stage, setStage] = useState<Stage>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const status = useQuery({ queryKey: statusKey, queryFn: apiClient.getTwoFactor });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: statusKey });
  const setup = useMutation({ mutationFn: apiClient.setUpTwoFactor, onSuccess: () => setPassword("") });
  const showCodes = (result: { recoveryCodes: string[] }) => {
    setCodes(result.recoveryCodes);
    refresh();
  };
  const enable = useMutation({ mutationFn: apiClient.enableTwoFactor, onSuccess: showCodes });
  const renew = useMutation({ mutationFn: apiClient.renewRecoveryCodes, onSuccess: showCodes });
  const disable = useMutation({
    mutationFn: apiClient.disableTwoFactor,
    onSuccess: () => {
      close();
      refresh();
      addToast("success", "Autentikasi dua langkah dimatikan");
    }
  });
  const pending = setup.isPending || enable.isPending || renew.isPending || disable.isPending;
  const failure = (setup.data ? enable.error : setup.error) ?? renew.error ?? disable.error;

  function open(next: Stage) {
    for (const mutation of [setup, enable, renew, disable]) mutation.reset();
    setStage(next);
    setPassword("");
    setCode("");
    setCodes(null);
  }
  function close() {
    open(null);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (setup.data) enable.mutate({ token: setup.data.token, code });
    else if (stage === "password") setup.mutate(password);
    else if (stage === "renew") renew.mutate(code);
    else if (stage === "disable") disable.mutate(code);
  };
  const action = setup.data ? "Aktifkan" : stage === "password" ? "Lanjut" : stage === "renew" ? "Buat kode baru" : "Matikan";

  return (
    <section className={className} aria-labelledby="profile-two-factor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="profile-two-factor" className={headingClass}>Autentikasi dua langkah</h2>
        {status.data?.enabled && (
          <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">Aktif</span>
        )}
      </div>
      {status.isPending && <Notice tone="info">Memuat status…</Notice>}
      {status.isError && <Notice tone="error">{status.error.message}</Notice>}
      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => { close(); queryClient.setQueryData<TwoFactorStatus>(statusKey, (known) => known && { ...known, recoveryCodesKept: true }); }} doneLabel="Selesai" />
      ) : stage ? (
        <form onSubmit={submit} className="max-w-md space-y-4">
          {setup.data && <TwoFactorSetupGuide setup={setup.data} />}
          {stage === "password" && !setup.data ? (
            <PasswordField label="Kata sandi Anda" autoComplete="current-password" required autoFocus value={password} onChange={(event) => setPassword(event.target.value)} hint="Untuk memastikan ini benar Anda." />
          ) : (
            <CodeField value={code} onChange={setCode} recovery={!setup.data} />
          )}
          {failure && <Notice tone="error">{failure.message}</Notice>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={primaryButtonClass}>{pending ? "Memeriksa…" : action}</button>
            <button type="button" onClick={close} className={secondaryButtonClass}>Batal</button>
          </div>
        </form>
      ) : status.data && (
        <>
          <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">
            {status.data.enabled
              ? `Masuk memerlukan kode dari aplikasi autentikator. Sisa kode pemulihan: ${status.data.recoveryCodesLeft}.`
              : !status.data.available
                ? "Akun ini masuk melalui penyedia identitas instansi, yang mengatur langkah keduanya sendiri."
                : "Tambahkan kode dari aplikasi autentikator, sehingga kata sandi yang bocor saja tidak cukup untuk masuk."}
            {status.data.enabled && status.data.required && " Instansi Anda mewajibkannya untuk admin."}
          </p>
          {status.data.enabled && !status.data.recoveryCodesKept ? (
            <Notice tone="error">Kode pemulihan Anda belum pernah dikonfirmasi tersimpan. Buat kode baru dan simpan, agar Anda tetap dapat masuk bila ponsel hilang.</Notice>
          ) : (
            status.data.enabled && status.data.recoveryCodesLeft < 3 && <Notice tone="info">Kode pemulihan hampir habis. Buat kode baru.</Notice>
          )}
          <div className="flex flex-wrap gap-2">
            {!status.data.enabled && status.data.available && <button type="button" onClick={() => open("password")} className={primaryButtonClass}>Aktifkan</button>}
            {status.data.enabled && <button type="button" onClick={() => open("renew")} className={secondaryButtonClass}>Buat kode pemulihan baru</button>}
            {status.data.enabled && !status.data.required && <button type="button" onClick={() => open("disable")} className={secondaryButtonClass}>Matikan</button>}
          </div>
        </>
      )}
    </section>
  );
}

/** Six digits from the app; with `recovery` also a recovery code. */
export function CodeField({ value, onChange, recovery }: { value: string; onChange: (value: string) => void; recovery: boolean }) {
  return (
    <TextField
      label="Kode verifikasi"
      name="code"
      autoComplete="one-time-code"
      inputMode={recovery ? "text" : "numeric"}
      autoCapitalize="none"
      spellCheck={false}
      required
      autoFocus
      maxLength={40}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      hint={recovery ? "6 angka dari aplikasi autentikator, atau salah satu kode pemulihan." : "6 angka yang sedang tampil di aplikasi."}
    />
  );
}
