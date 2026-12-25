import { FileSpreadsheet, FileText, Mail, RotateCw, Webhook, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";

import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../../components/ui/QueryState";
import { primaryButtonClass } from "../../components/ui/form";
import { useDismissFailedWork, useFailedWork, useRetryAllFailedWork, useRetryFailedWork } from "../../hooks/useFailedWork";
import { useToast } from "../../hooks/useToast";
import { formatDateTime, formatNumber } from "../../lib/format";

import type { FailedWork, FailedWorkKind } from "../../types/failed-work";

const KINDS: Record<FailedWorkKind, { label: string; icon: LucideIcon; waiting: string }> = {
  upload: { label: "Unggahan", icon: FileSpreadsheet, waiting: "unggahan" },
  report: { label: "Laporan", icon: FileText, waiting: "laporan" },
  mail: { label: "Surel", icon: Mail, waiting: "surel" },
  webhook: { label: "Webhook", icon: Webhook, waiting: "webhook" }
};
const actionClass =
  "inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700";

/** Uploads, reports and mails that broke because of the system, to try again once it is well. */
export function FailedWorkPage() {
  const list = useFailedWork();
  const [retry, dismiss, retryAll] = [useRetryFailedWork(), useDismissFailedWork(), useRetryAllFailedWork()];
  const { addToast } = useToast();
  const heading = useRef<HTMLHeadingElement>(null);
  const [asking, setAsking] = useState<{ action: "resend" | "dismiss"; item: FailedWork } | null>(null);
  const items = list.data?.data ?? [];
  const waiting = Object.entries(list.data?.meta.waiting ?? {}) as Array<[FailedWorkKind, number]>;
  const pending = retry.isPending || dismiss.isPending || retryAll.isPending;

  const outcome = (message: string) => ({ onSuccess: () => addToast("success", message), onError: (error: Error) => addToast("error", error.message) });
  const start = (item: FailedWork) => retry.mutate(item, outcome(`"${item.title}" dicoba lagi`));
  // The row and its buttons go away with the answer.
  const focusHeading = () => heading.current?.focus();

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-12">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 ref={heading} tabIndex={-1} className="font-heading text-2xl font-bold tracking-tight text-slate-900 outline-none dark:text-slate-100">Pekerjaan gagal</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Unggahan, laporan, surel, dan webhook yang tetap gagal setelah beberapa kali dicoba, misalnya karena penyimpanan atau server surel terputus. Perbaiki penyebabnya, lalu coba lagi.
          </p>
        </div>
        {items.some((item) => !item.mayHaveArrived) && (
          <button
            type="button"
            disabled={pending}
            onClick={() => retryAll.mutate(undefined, { onSuccess: ({ started }) => { addToast("success", `${formatNumber(started)} pekerjaan dicoba lagi`); focusHeading(); }, onError: (error) => addToast("error", error.message) })}
            className={`${primaryButtonClass} shrink-0`}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Coba semua lagi
          </button>
        )}
      </header>

      <section aria-label="Daftar pekerjaan gagal" className="rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <p className="border-b border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400" data-testid="work-waiting">
          Sedang menunggu atau dikerjakan: {waiting.map(([kind, count]) => `${formatNumber(count)} ${KINDS[kind].waiting}`).join(", ") || "…"}
        </p>
        <QueryState {...queryStateProps(list, items.length === 0)} loadingLabel="Memuat daftar…" errorTitle="Gagal memuat daftar." emptyTitle="Tidak ada pekerjaan yang gagal.">
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((item) => {
              const { label, icon: Icon } = KINDS[item.kind];
              return (
                <li key={`${item.kind}-${item.id}`} data-testid="failed-work-row" className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 gap-3">
                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
                    <div className="min-w-0 space-y-1">
                      <h2 className="break-words text-sm font-bold text-slate-900 dark:text-slate-100">{item.title}</h2>
                      <p className="break-words text-xs text-slate-600 dark:text-slate-400">
                        {[label, item.person, formatDateTime(item.failedAt)].filter(Boolean).join(" · ")}
                      </p>
                      {item.mayHaveArrived && <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">Mungkin sudah sampai: sambungan terputus saat surel diserahkan.</p>}
                      <p className="break-all font-mono text-xs text-slate-600 dark:text-slate-400">{item.detail}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => { if (item.mayHaveArrived) setAsking({ action: "resend", item }); else { start(item); focusHeading(); } }}
                      className={actionClass}
                      aria-label={`${item.mayHaveArrived ? "Kirim ulang" : "Coba lagi"} ${item.title}`}
                    >
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.mayHaveArrived ? "Kirim ulang" : "Coba lagi"}
                    </button>
                    <button type="button" disabled={pending} onClick={() => setAsking({ action: "dismiss", item })} className={actionClass} aria-label={`Abaikan ${item.title}`}>Abaikan</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </QueryState>
      </section>
      <ConfirmDialog
        open={asking !== null}
        title={asking?.action === "resend" ? "Kirim ulang surel ini?" : "Abaikan pekerjaan ini?"}
        description={asking && (asking.action === "resend"
          ? `${asking.item.person ?? "Penerima"} mungkin sudah menerimanya, dan akan mendapatkannya dua kali.`
          : `"${asking.item.title}" tidak akan dicoba lagi. ${asking.item.kind === "upload" ? "Pengunggahnya dapat mengunggah ulang." : asking.item.kind === "report" ? "Peminta dapat membuatnya ulang." : "Penerimanya tidak akan mendapatkannya."}`)}
        confirmLabel={asking?.action === "resend" ? "Kirim ulang" : "Abaikan"}
        destructive={asking?.action !== "resend"}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking?.action === "resend") start(asking.item);
          else if (asking) dismiss.mutate(asking.item, outcome("Pekerjaan diabaikan"));
          setAsking(null);
          requestAnimationFrame(focusHeading);
        }}
      />
    </div>
  );
}
