import type { ReactNode } from "react";
import type { MapStatus } from "./region-stat";

export const PANEL_CARD = "rounded-[24px] bg-white border border-slate-100 p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900";

export function PanelMessage({ tone = "muted", children, onRetry }: { tone?: "muted" | "error"; children: ReactNode; onRetry?: () => void }) {
  return (
    <div
      className={`rounded-2xl border p-4 text-center text-xs font-semibold ${
        tone === "error"
          ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
          : "border-slate-100 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400"
      }`}
      role={tone === "error" ? "alert" : undefined}
    >
      <p>{children}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 rounded-full bg-rose-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-rose-500"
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
