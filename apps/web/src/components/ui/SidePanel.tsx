import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import type { ReactNode } from "react";

interface SidePanelProps {
  title: string;
  description?: string;
  /** False while a ConfirmDialog is shown: a modal panel makes everything outside it unusable. */
  open?: boolean;
  onClose: () => void;
  /** Where the focus goes when the panel closes. Null: back to the button that opened it. */
  returnFocusTo?: () => HTMLElement | null;
  children: ReactNode;
}

/** A form or detail view that slides over the page from the right. */
export function SidePanel({ title, description, open = true, onClose, returnFocusTo, children }: SidePanelProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-slate-950/50" />
        <Dialog.Content
          {...(description ? {} : { "aria-describedby": undefined })}
          onCloseAutoFocus={(event) => {
            const target = returnFocusTo?.();
            if (!target) return;
            event.preventDefault();
            target.focus();
          }}
          className="fixed inset-y-0 right-0 z-[61] flex w-[min(100vw,520px)] flex-col gap-5 overflow-y-auto border-l border-slate-200 bg-white p-5 shadow-xl sm:p-6 dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="break-words text-lg font-bold text-slate-900 dark:text-slate-100">{title}</Dialog.Title>
              {description && <Dialog.Description className="break-all text-sm text-slate-500 dark:text-slate-400">{description}</Dialog.Description>}
            </div>
            <Dialog.Close className="shrink-0 rounded-full p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800" aria-label="Tutup panel">
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
