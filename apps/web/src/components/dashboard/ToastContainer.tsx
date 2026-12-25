import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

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

const TOAST_CONFIG: Record<ToastKind, { icon: typeof AlertCircle; background: string; border: string; text: string }> = {
  success: {
    icon: CheckCircle2,
    background: "bg-emerald-50 dark:bg-emerald-950",
    border: "border-emerald-300 dark:border-emerald-700",
    text: "text-emerald-900 dark:text-emerald-100"
  },
  error: {
    icon: AlertCircle,
    background: "bg-rose-50 dark:bg-rose-950",
    border: "border-rose-300 dark:border-rose-700",
    text: "text-rose-900 dark:text-rose-100"
  },
  info: {
    icon: Info,
    background: "bg-blue-50 dark:bg-blue-950",
    border: "border-blue-300 dark:border-blue-700",
    text: "text-blue-900 dark:text-blue-100"
  }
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
              className={`pointer-events-auto flex items-start gap-3 rounded-2xl border ${config.background} ${config.border} ${config.text} p-4 shadow-xl`}
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1 break-words text-sm font-medium leading-5">{toast.message}</div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                className="-m-1.5 shrink-0 rounded-full p-1.5 transition hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current dark:hover:bg-white/10"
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
