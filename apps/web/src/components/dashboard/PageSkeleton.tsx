/** Suspense fallback while a lazily loaded route chunk downloads; matches the periods-pending shell. */
export function PageSkeleton({ label = "Memuat halaman…" }: { label?: string }) {
  return (
    <section
      className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-3xl border border-slate-100 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900"
      aria-live="polite"
      aria-busy="true"
      data-testid="page-skeleton"
    >
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" aria-hidden="true" />
      <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">{label}</p>
    </section>
  );
}
