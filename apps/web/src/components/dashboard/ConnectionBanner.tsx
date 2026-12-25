import { useQueryClient } from "@tanstack/react-query";
import { CloudOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { renewSession, useAuth } from "../../lib/auth";
import { formatDateTime } from "../../lib/format";
import { goingLive, useKeptSince } from "../../lib/kept-data";

const RETRY_MS = 30_000;

/** Says that the figures on screen are kept ones, from when, and looks for the server again. */
export function ConnectionBanner() {
  const { status } = useAuth();
  const keptSince = useKeptSince();
  const queryClient = useQueryClient();
  const [trying, setTrying] = useState(false);
  const away = status === "offline" || keptSince !== null;

  const reconnect = useCallback(async () => {
    setTrying(true);
    try {
      await renewSession();
      // Pages opened before must not show their old figures again without this notice.
      queryClient.removeQueries({ type: "inactive" });
      await goingLive(() => queryClient.invalidateQueries());
    } catch {
      // Still away; the next attempt follows.
    } finally {
      setTrying(false);
    }
  }, [queryClient]);

  useEffect(() => {
    if (!away) return;
    const attempt = () => void reconnect();
    const timer = window.setInterval(attempt, RETRY_MS);
    window.addEventListener("online", attempt);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", attempt);
    };
  }, [away, reconnect]);

  if (!away) return null;
  return (
    <div role="status" data-testid="connection-banner" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
      <CloudOff className="h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-60">
        <strong>Tidak terhubung ke server.</strong>{" "}
        {keptSince === null ? "Hanya data yang pernah dibuka di perangkat ini yang dapat tampil." : `Angka yang tampil tersimpan pada ${formatDateTime(new Date(keptSince).toISOString())} dan mungkin sudah berubah.`}
      </p>
      <button type="button" onClick={() => void reconnect()} disabled={trying} className="min-h-9 rounded-full border border-amber-400 px-3 text-xs font-bold hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 disabled:opacity-60 dark:border-amber-600 dark:hover:bg-amber-900/50">
        {trying ? "Menghubungkan…" : "Coba lagi"}
      </button>
    </div>
  );
}
