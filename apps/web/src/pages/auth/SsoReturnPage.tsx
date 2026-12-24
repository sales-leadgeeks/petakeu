import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { apiClient } from "../../api/client";
import { Notice, primaryButtonClass } from "../../components/ui/form";
import { signIn, type TwoFactorStep } from "../../lib/auth";
import { takeReturnPath } from "../../lib/return-path";

import { AuthLayout } from "./AuthLayout";
import { SecondFactorStep } from "./SecondFactorStep";

/** Where the identity provider sends people back to. */
export function SsoReturnPage() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const [step, setStep] = useState<TwoFactorStep["twoFactor"] | null>(null);
  const goOn = () => navigate(takeReturnPath(), { replace: true });
  const { mutate, error } = useMutation({
    mutationFn: (query: string) => signIn(() => apiClient.finishSso(query)),
    onSuccess: (result) => ("twoFactor" in result ? setStep(result.twoFactor) : goOn())
  });
  // The provider's answer works once, and effects run twice in development.
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    mutate(search || "?");
  }, [mutate, search]);

  if (step) return <SecondFactorStep step={step} onDone={goOn} onCancel={() => navigate("/login", { replace: true })} />;
  return (
    <AuthLayout title={error ? "Tidak dapat masuk" : "Sebentar lagi…"}>
      {error ? (
        <>
          <Notice tone="error">{error.message}</Notice>
          <Link to="/login" replace className={`${primaryButtonClass} w-full`}>Kembali ke halaman masuk</Link>
        </>
      ) : (
        <Notice tone="info">Memeriksa jawaban dari penyedia identitas…</Notice>
      )}
    </AuthLayout>
  );
}
