import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { apiClient } from "../../api/client";
import { Notice, TextField, primaryButtonClass } from "../../components/ui/form";

import { AuthLayout } from "./AuthLayout";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const options = useQuery({ queryKey: ["auth-options"], queryFn: apiClient.getAuthOptions });
  const request = useMutation({ mutationFn: apiClient.forgotPassword });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    request.mutate(email);
  };

  return (
    <AuthLayout title="Lupa kata sandi">
      {options.data?.passwordResetByEmail === false ? (
        <Notice tone="info">
          Pengiriman email belum diaktifkan di sistem ini. Minta admin Petakeu instansi Anda membuatkan tautan untuk mengatur ulang kata sandi.
        </Notice>
      ) : request.isSuccess ? (
        <Notice tone="success">
          Jika <strong>{email}</strong> terdaftar, tautan untuk membuat kata sandi baru akan tiba dalam beberapa menit dan berlaku 1 jam. Periksa juga folder spam.
        </Notice>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {request.isError && <Notice tone="error">{request.error.message}</Notice>}
          <TextField label="Email" type="email" autoComplete="username" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} hint="Kami akan mengirim tautan untuk membuat kata sandi baru." />
          <button type="submit" disabled={request.isPending} className={`${primaryButtonClass} w-full`}>
            {request.isPending ? "Mengirim…" : "Kirim tautan"}
          </button>
        </form>
      )}
      <Link to="/login" className="inline-block text-sm font-semibold text-emerald-800 underline-offset-4 hover:underline dark:text-emerald-400">Kembali ke halaman masuk</Link>
    </AuthLayout>
  );
}
