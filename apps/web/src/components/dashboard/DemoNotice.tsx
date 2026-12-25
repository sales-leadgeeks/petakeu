import { FlaskConical } from "lucide-react";

import { useFreshness } from "../../hooks/useFreshness";

/** On every page, for everyone: nobody may take invented figures for real ones. */
export function DemoNotice() {
  const { data } = useFreshness();
  if (!data?.demo) return null;
  return (
    <p role="note" data-testid="demo-notice" className="ls-well mb-6 flex items-center gap-3.5 px-5 py-3 text-sm">
      <span className="ls-icon is-small shrink-0 [--a:#bfe9ff] [--b:#5cc3f0]" aria-hidden="true"><FlaskConical className="h-4.5 w-4.5" /></span>
      <span><strong>Data contoh.</strong> Semua angka di sini dibuat-buat untuk mencoba Petakeu, bukan penerimaan yang sebenarnya. Jangan unggah data yang sebenarnya ke sini.</span>
    </p>
  );
}
