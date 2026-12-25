import { cn } from "../../lib/utils";

import type { ReactNode } from "react";
import type { MapStatus } from "./region-stat";

export const PANEL_CARD = "ls-card p-5 sm:p-6";
/** Quiet buttons of the page. */
export const PILL_BUTTON =
  "ls-card ls-pill ls-lift inline-flex min-h-11 items-center justify-center gap-2 px-5 text-sm font-semibold text-(--ink) disabled:cursor-not-allowed disabled:opacity-60";
/** Small facts beside a heading. */
export const CHIP = "ls-well ls-pill inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1 text-xs font-semibold";

export function PanelMessage({ tone = "muted", children, onRetry }: { tone?: "muted" | "error"; children: ReactNode; onRetry?: () => void }) {
  return (
    <div
      className={cn("ls-well p-4 text-center text-sm font-medium", tone === "error" ? "text-rose-800 dark:text-rose-200" : "text-(--ink)/80")}
      role={tone === "error" ? "alert" : undefined}
    >
      <p>{children}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className={cn(PILL_BUTTON, "mt-3")}
        >
          Coba lagi
        </button>
      )}
    </div>
  );
}

interface PanelQuery {
  data?: unknown;
  isError: boolean;
  isPlaceholderData?: boolean;
  refetch: () => unknown;
}

/**
 * Loading, empty and error states of a dashboard panel: first those of the map
 * itself, then those of the panel's own query. Children render once both are ready.
 */
export function PanelBody({ status, onRetry, query, children }: { status: MapStatus; onRetry: () => void; query: PanelQuery; children: ReactNode }) {
  if (status === "loading") return <PanelMessage>Memuat data…</PanelMessage>;
  if (status === "empty") return <PanelMessage>Belum ada data untuk periode ini.</PanelMessage>;
  if (status === "error") return <PanelMessage tone="error" onRetry={onRetry}>Gagal memuat</PanelMessage>;
  if (query.isError && !query.data) return <PanelMessage tone="error" onRetry={() => void query.refetch()}>Gagal memuat</PanelMessage>;
  if (!query.data || query.isPlaceholderData) return <PanelMessage>Memuat data…</PanelMessage>;
  return <>{children}</>;
}
