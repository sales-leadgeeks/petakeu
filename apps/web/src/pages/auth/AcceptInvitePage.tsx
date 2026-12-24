import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { ApiHttpError, apiClient } from "../../api/client";
import { Notice, PASSWORD_HINT, PasswordField, TextField, primaryButtonClass, secondaryButtonClass } from "../../components/ui/form";
import { signIn, type TwoFactorStep } from "../../lib/auth";
import { ROLE_LABELS } from "../../lib/labels";
import { linkToken } from "../../lib/return-path";

import { AuthLayout } from "./AuthLayout";
import { SecondFactorStep } from "./SecondFactorStep";

export function AcceptInvitePage() {
  const token = linkToken(useLocation().hash);
  const navigate = useNavigate();
  const [name, setName] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<TwoFactorStep["twoFactor"] | null>(null);
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => apiClient.getInvite(token!),
    enabled: token !== null,
    retry: false
  });
  const accept = useMutation({
    mutationFn: (input: { token: string; name: string; password: string }) => signIn(() => apiClient.acceptInvite(input)),
    onSuccess: (result) => ("twoFactor" in result ? setStep(result.twoFactor) : navigate("/map", { replace: true }))
  });

  if (step) {
    // The account exists now. Without a code, signing in goes on where this stopped.
    return <SecondFactorStep step={step} onDone={() => navigate("/map", { replace: true })} onCancel={() => navigate("/login", { replace: true })} />;
  }

  if (!token || (invite.error instanceof ApiHttpError && invite.error.status === 410)) {
    return (
      <AuthLayout title="Undangan tidak berlaku">
        <Notice tone="error">Undangan ini sudah dipakai, dibatalkan, atau kedaluwarsa. Minta admin mengirim undangan baru.</Notice>
        <Link to="/login" className={`${secondaryButtonClass} w-full`}>Saya sudah punya akun</Link>
      </AuthLayout>
    );
  }
  if (invite.isError) {
    return (
      <AuthLayout title="Undangan">
        <Notice tone="error">{invite.error.message}</Notice>
        <button type="button" onClick={() => void invite.refetch()} className={`${primaryButtonClass} w-full`}>Coba lagi</button>
      </AuthLayout>
    );
  }
  if (!invite.data) {
    return (
      <AuthLayout title="Undangan">
        <Notice tone="info">Memeriksa undangan…</Notice>
      </AuthLayout>
    );
  }

  const currentName = name ?? invite.data.name;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    accept.mutate({ token, name: currentName, password });
  };

  return (
    <AuthLayout title="Buat akun Anda" intro={<>Anda diundang sebagai <strong>{ROLE_LABELS[invite.data.role]}</strong>.</>}>
      <form onSubmit={submit} className="space-y-4">
        {accept.isError && <Notice tone="error">{accept.error.message}</Notice>}
        <TextField label="Email" type="email" autoComplete="username" value={invite.data.email} readOnly hint="Dipakai untuk masuk." />
        <TextField label="Nama lengkap" autoComplete="name" required minLength={2} maxLength={120} value={currentName} onChange={(event) => setName(event.target.value)} />
        <PasswordField label="Kata sandi" autoComplete="new-password" required minLength={12} value={password} onChange={(event) => setPassword(event.target.value)} hint={PASSWORD_HINT} />
        <button type="submit" disabled={accept.isPending} className={`${primaryButtonClass} w-full`}>
          {accept.isPending ? "Membuat akun…" : "Buat akun dan masuk"}
        </button>
      </form>
    </AuthLayout>
  );
}
