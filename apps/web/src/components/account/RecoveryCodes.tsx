import { useMutation } from "@tanstack/react-query";
import { Copy, Download } from "lucide-react";
import { useState } from "react";

import { apiClient } from "../../api/client";
import { useToast } from "../../hooks/useToast";
import { Notice, primaryButtonClass, secondaryButtonClass } from "../ui/form";

/** Shown once. `onDone` is only reachable after saying that the codes are kept. */
export function RecoveryCodes({ codes, onDone, doneLabel }: { codes: readonly string[]; onDone: () => void; doneLabel: string }) {
  const { addToast } = useToast();
  const [kept, setKept] = useState(false);
  const confirm = useMutation({ mutationFn: apiClient.confirmRecoveryCodes });
  const done = () => {
    // Not worth holding anyone up for: the profile page then keeps asking.
    confirm.mutate();
    onDone();
  };
  const text = codes.join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      addToast("success", "Kode pemulihan disalin");
    } catch {
      addToast("error", "Kode tidak dapat disalin otomatis. Pilih teksnya lalu salin");
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Kode pemulihan Petakeu\n\n${text}\n`], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "petakeu-kode-pemulihan.txt";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <Notice tone="info">
        Simpan kode ini di tempat aman, terpisah dari ponsel Anda. Jika ponsel hilang, satu kode dapat dipakai satu kali sebagai pengganti kode aplikasi.
        Kode tidak akan ditampilkan lagi.
      </Notice>
      <ul aria-label="Kode pemulihan" className="grid gap-x-6 gap-y-1 rounded-xl bg-slate-100 p-4 font-mono text-sm text-slate-900 sm:grid-cols-2 dark:bg-slate-800 dark:text-slate-100">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void copy()} className={secondaryButtonClass}><Copy className="h-4 w-4" aria-hidden="true" />Salin</button>
        <button type="button" onClick={download} className={secondaryButtonClass}><Download className="h-4 w-4" aria-hidden="true" />Unduh</button>
      </div>
      <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={kept} onChange={(event) => setKept(event.target.checked)} className="mt-1 h-4 w-4 accent-emerald-700" />
        Saya sudah menyimpan kode ini
      </label>
      <button type="button" disabled={!kept} onClick={done} className={`${primaryButtonClass} w-full sm:w-auto`}>{doneLabel}</button>
    </div>
  );
}
