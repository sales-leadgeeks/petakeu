import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";

import { apiClient } from "../../api/client";
import { useToast } from "../../hooks/useToast";
import { saveFile } from "../../lib/download";

import type { UploadRecord } from "../../types/upload";

export function DownloadUploadFile({ upload, className = "" }: { upload: Pick<UploadRecord, "uploadId" | "filename" | "fileAvailable">; className?: string }) {
  const { addToast } = useToast();
  const download = useMutation({
    mutationFn: () => apiClient.downloadUploadFile(upload.uploadId),
    onSuccess: ({ file, filename }) => saveFile(file, filename),
    onError: (error) => addToast("error", error.message)
  });
  if (!upload.fileAvailable) return null;
  return (
    <button
      type="button"
      disabled={download.isPending}
      aria-label={`Unduh berkas asli ${upload.filename}`}
      onClick={(event) => {
        // The row around it opens the upload.
        event.stopPropagation();
        download.mutate();
      }}
      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-slate-300 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-60 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800 ${className}`}
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      {download.isPending ? "Mengunduh…" : "Unduh berkas asli"}
    </button>
  );
}
