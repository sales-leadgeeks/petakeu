import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

import { cn } from "../../lib/utils";

export type ToastKind = "success" | "error" | "info";

export interface ToastMessage {
  id: string;
  kind: ToastKind;
  message: string;
}

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

/** The colour of each kind lies in its icon; the words say the rest. */
const TOAST_CONFIG: Record<ToastKind, { icon: typeof AlertCircle; metal: string }> = {
  success: { icon: CheckCircle2, metal: "" },
  error: { icon: AlertCircle, metal: "[--a:#ffc2b8] [--b:#ff7d86]" },
  info: { icon: Info, metal: "[--a:#bfe9ff] [--b:#5cc3f0]" }
};

/**
 * Toast stack. The list is a polite live region; error toasts are `role="alert"` (assertive).
 */
export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-6 z-[10000] flex items-start justify-end px-4 sm:px-6">
      <div role="status" aria-live="polite" aria-atomic="false" className="flex w-full max-w-sm flex-col gap-3">
        {toasts.map((toast) => {
          const config = TOAST_CONFIG[toast.kind];
          const Icon = config.icon;
          return (
            <div
              key={toast.id}
              {...(toast.kind === "error" ? { role: "alert" } : {})}
              className="ls-card pointer-events-auto flex items-center gap-3.5 p-3.5 pr-4 [--r:24px]"
            >
              <span className={cn("ls-icon is-small shrink-0", config.metal)} aria-hidden="true"><Icon className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1 break-words text-sm font-semibold leading-5 text-(--ink)">{toast.message}</div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                className="-m-1.5 shrink-0 rounded-full p-1.5 text-(--ink) hover:bg-(--c2)/20"
              >
                <span className="sr-only">Tutup notifikasi</span>
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
