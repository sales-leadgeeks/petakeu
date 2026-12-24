import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { ApiHttpError, apiClient } from "../../api/client";
import { Notice, PASSWORD_HINT, PasswordField, primaryButtonClass } from "../../components/ui/form";
import { signOut } from "../../lib/auth";
import { linkToken } from "../../lib/return-path";

import { AuthLayout } from "./AuthLayout";

export function ResetPasswordPage() {
  const token = linkToken(useLocation().hash);
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const reset = useMutation({
    // The server ends every session of the account, perhaps the one in this browser.
    mutationFn: (input: { token: string; password: string }) => signOut(() => apiClient.resetPassword(input)),
    onSuccess: () => navigate("/login?reset=1", { replace: true })
  });
  const linkInvalid = !token || (reset.error instanceof ApiHttpError && reset.error.status === 410);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (token) reset.mutate({ token, password });
  };

  if (linkInvalid) {
    return (
      <AuthLayout title="Tautan tidak berlaku">
        <Notice tone="error">Tautan ini sudah dipakai, kedaluwarsa, atau tidak lengkap.</Notice>
        <Link to="/forgot-password" className={`${primaryButtonClass} w-full`}>Minta tautan baru</Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Buat kata sandi baru" intro="Setelah disimpan, semua perangkat yang masuk dengan akun ini akan dikeluarkan.">
      <form onSubmit={submit} className="space-y-4">
        {reset.isError && <Notice tone="error">{reset.error.message}</Notice>}
        <PasswordField label="Kata sandi baru" autoComplete="new-password" required minLength={12} autoFocus value={password} onChange={(event) => setPassword(event.target.value)} hint={PASSWORD_HINT} />
        <button type="submit" disabled={reset.isPending} className={`${primaryButtonClass} w-full`}>
          {reset.isPending ? "Menyimpan…" : "Simpan kata sandi"}
        </button>
      </form>
    </AuthLayout>
  );
}
