import { useMutation, useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { apiClient } from "../../api/client";
import { Notice, PasswordField, TextField, primaryButtonClass, secondaryButtonClass } from "../../components/ui/form";
import { signIn, useAuth, type TwoFactorStep } from "../../lib/auth";
import { rememberReturnPath, safeReturnPath } from "../../lib/return-path";

import { AuthLayout } from "./AuthLayout";
import { SecondFactorStep } from "./SecondFactorStep";

export function LoginPage() {
  const { status, expired } = useAuth();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<TwoFactorStep["twoFactor"] | null>(null);
  const login = useMutation({
    mutationFn: (input: { email: string; password: string }) => signIn(() => apiClient.login(input)),
    onSuccess: (result) => {
      if ("twoFactor" in result) setStep(result.twoFactor);
    }
  });

  const options = useQuery({ queryKey: ["auth-options"], queryFn: apiClient.getAuthOptions, staleTime: Infinity });
  const sso = useMutation({
    mutationFn: apiClient.startSso,
    onSuccess: ({ url }) => {
      rememberReturnPath(searchParams.get("next"));
      window.location.assign(url);
    }
  });
  const error = login.error ?? sso.error;

  // Before the redirect: recovery codes are shown after signing in.
  if (step) return <SecondFactorStep key={step.challenge} step={step} onDone={() => setStep(null)} onCancel={() => { setStep(null); setPassword(""); }} />;
  if (status === "signed-in") return <Navigate to={safeReturnPath(searchParams.get("next"))} replace />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    login.mutate({ email, password });
  };

  return (
    <AuthLayout title="Masuk" intro="Gunakan akun yang diberikan admin Petakeu instansi Anda.">
      {error ? (
        <Notice tone="error">{error.message}</Notice>
      ) : searchParams.has("reset") ? (
        <Notice tone="success">Kata sandi baru tersimpan. Silakan masuk.</Notice>
      ) : (
        expired && <Notice tone="info">Sesi Anda telah berakhir. Silakan masuk kembali.</Notice>
      )}
      <form onSubmit={submit} className="space-y-4">
        <TextField label="Email" type="email" name="email" autoComplete="username" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} />
        <PasswordField label="Kata sandi" name="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        <button type="submit" disabled={login.isPending} className={`${primaryButtonClass} w-full`}>
          {login.isPending ? "Memeriksa…" : "Masuk"}
        </button>
      </form>
      {options.data?.sso && (
        <button type="button" disabled={sso.isPending || sso.isSuccess} onClick={() => sso.mutate()} className={`${secondaryButtonClass} w-full`}>
          <Building2 className="h-4 w-4" aria-hidden="true" />
          Masuk dengan {options.data.sso.label}
        </button>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm font-semibold text-emerald-800 dark:text-emerald-400">
        <Link to="/forgot-password" className="underline-offset-4 hover:underline">Lupa kata sandi?</Link>
        <Link to="/map" className="underline-offset-4 hover:underline">Lihat peta publik</Link>
      </div>
    </AuthLayout>
  );
}
