import { useMemo } from "react";
import { encode } from "uqr";

/** One path for all dark modules: a QR code has over a thousand. */
function qrPath(text: string): { path: string; size: number } {
  const { data, size } = encode(text, { ecc: "M", border: 2 });
  const path = data.map((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")).join("")).join("");
  return { path, size };
}

/** What to do in the authenticator app before typing the first code. */
export function TwoFactorSetupGuide({ setup }: { setup: { secret: string; uri: string } }) {
  const { path, size } = useMemo(() => qrPath(setup.uri), [setup.uri]);
  return (
    <div className="space-y-4 text-sm leading-6 text-slate-700 dark:text-slate-300">
      <p>
        Pindai kode ini dengan aplikasi autentikator, misalnya Google Authenticator, Microsoft Authenticator, atau Aegis. Lalu masukkan 6 angka yang
        muncul di aplikasi.
      </p>
      {/* Scanners need dark on light, also in dark mode. */}
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Kode QR untuk aplikasi autentikator" shapeRendering="crispEdges" className="mx-auto block w-48 rounded-xl border border-slate-200 bg-white dark:border-slate-700">
        <path d={path} fill="#0f172a" />
      </svg>
      <div>
        <p className="text-xs text-slate-500 dark:text-slate-400">Tidak bisa memindai? Ketik kunci ini di aplikasi:</p>
        <p className="mt-1 break-all rounded-xl bg-slate-100 px-3 py-2 font-mono text-sm text-slate-900 select-all dark:bg-slate-800 dark:text-slate-100" data-testid="totp-secret">
          {setup.secret.match(/.{1,4}/g)?.join(" ")}
        </p>
      </div>
    </div>
  );
}
