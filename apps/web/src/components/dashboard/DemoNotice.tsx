import { FlaskConical } from "lucide-react";

import { useFreshness } from "../../hooks/useFreshness";

/** On every page, for everyone: nobody may take invented figures for real ones. */
export function DemoNotice() {
  const { data } = useFreshness();
  if (!data?.demo) return null;
  return (
    <p role="note" data-testid="demo-notice" className="mb-4 flex items-center gap-2.5 rounded-2xl border border-sky-300 bg-sky-50 px-4 py-2.5 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100">
      <FlaskConical className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span><strong>Data contoh.</strong> Semua angka di sini dibuat-buat untuk mencoba Petakeu, bukan penerimaan yang sebenarnya. Jangan unggah data yang sebenarnya ke sini.</span>
    </p>
  );
}
