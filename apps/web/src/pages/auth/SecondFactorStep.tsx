import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { ApiHttpError, apiClient } from "../../api/client";
import { RecoveryCodes } from "../../components/account/RecoveryCodes";
import { CodeField } from "../../components/account/TwoFactorCard";
import { TwoFactorSetupGuide } from "../../components/account/TwoFactorSetupGuide";
import { Notice, primaryButtonClass, secondaryButtonClass } from "../../components/ui/form";
import { signIn, type TwoFactorStep } from "../../lib/auth";

import { AuthLayout } from "./AuthLayout";

interface SecondFactorStepProps {
  step: TwoFactorStep["twoFactor"];
  /** Signed in, and any recovery codes have been seen. */
  onDone: () => void;
  onCancel: () => void;
}

/** Second page of a sign-in: a code from the app, or connecting the app first. */
export function SecondFactorStep({ step, onDone, onCancel }: SecondFactorStepProps) {
  const [code, setCode] = useState("");
  const verify = useMutation({
    mutationFn: (value: string) => signIn(() => apiClient.verifySecondFactor({ challenge: step.challenge, code: value })),
    onSuccess: (session) => {
      if (!session.recoveryCodes) onDone();
    }
  });
  const codes = verify.data?.recoveryCodes;
  if (codes) {
    return (
      <AuthLayout title="Simpan kode pemulihan">
        <RecoveryCodes codes={codes} onDone={onDone} doneLabel="Lanjut ke Petakeu" />
      </AuthLayout>
    );
  }
  const ended = verify.error instanceof ApiHttpError && verify.error.code === "CHALLENGE_ENDED";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    verify.mutate(code);
  };

  return (
    <AuthLayout
      title={step.setup ? "Aktifkan autentikasi dua langkah" : "Masukkan kode"}
      intro={step.setup ? "Instansi Anda mewajibkan langkah ini untuk admin." : "Akun Anda dilindungi autentikasi dua langkah."}
    >
      {verify.isError && <Notice tone="error">{verify.error.message}</Notice>}
      {!ended && (
        <form onSubmit={submit} className="space-y-4">
          {step.setup && <TwoFactorSetupGuide setup={step.setup} />}
          <CodeField value={code} onChange={setCode} recovery={!step.setup} />
          <button type="submit" disabled={verify.isPending} className={`${primaryButtonClass} w-full`}>
            {verify.isPending ? "Memeriksa…" : "Verifikasi"}
          </button>
        </form>
      )}
      <button type="button" onClick={onCancel} className={`${secondaryButtonClass} w-full`}>Kembali ke halaman masuk</button>
    </AuthLayout>
  );
}
