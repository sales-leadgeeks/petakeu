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
    <div role="status" data-testid="connection-banner" className="ls-card mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 text-sm">
      <span className="ls-icon is-small shrink-0 [--a:#ffe08a] [--b:#ffa94d]" aria-hidden="true"><CloudOff className="h-4.5 w-4.5" /></span>
      <p className="min-w-0 flex-1 basis-60">
        <strong>Tidak terhubung ke server.</strong>{" "}
        {keptSince === null ? "Hanya data yang pernah dibuka di perangkat ini yang dapat tampil." : `Angka yang tampil tersimpan pada ${formatDateTime(new Date(keptSince).toISOString())} dan mungkin sudah berubah.`}
      </p>
      <button type="button" onClick={() => void reconnect()} disabled={trying} className="ls-well ls-pill min-h-11 px-5 text-sm font-semibold disabled:opacity-60">
        {trying ? "Menghubungkan…" : "Coba lagi"}
      </button>
    </div>
  );
}
