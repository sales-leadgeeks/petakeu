import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { apiClient } from "../../api/client";
import { Notice, PasswordField, TextField, primaryButtonClass } from "../../components/ui/form";
import { signIn, useAuth } from "../../lib/auth";
import { safeReturnPath } from "../../lib/return-path";

import { AuthLayout } from "./AuthLayout";

export function LoginPage() {
  const { status, expired } = useAuth();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation({ mutationFn: (input: { email: string; password: string }) => signIn(() => apiClient.login(input)) });

  if (status === "signed-in") return <Navigate to={safeReturnPath(searchParams.get("next"))} replace />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    login.mutate({ email, password });
  };

  return (
    <AuthLayout title="Masuk" intro="Gunakan akun yang diberikan admin Petakeu instansi Anda.">
      {login.isError ? (
        <Notice tone="error">{login.error.message}</Notice>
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
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm font-semibold text-emerald-800 dark:text-emerald-400">
        <Link to="/forgot-password" className="underline-offset-4 hover:underline">Lupa kata sandi?</Link>
        <Link to="/map" className="underline-offset-4 hover:underline">Lihat peta publik</Link>
      </div>
    </AuthLayout>
  );
}
