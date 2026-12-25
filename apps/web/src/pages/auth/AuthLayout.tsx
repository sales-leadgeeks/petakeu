import { Map as MapIcon } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";

/** Shell of the pages for people who are not signed in. */
export function AuthLayout({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} — Petakeu`;
  }, [title]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-[#f3f4f6] p-4 dark:bg-slate-950">
      <Link to="/map" className="flex items-center gap-3 rounded-2xl p-2 text-slate-900 focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-slate-100">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400">
          <MapIcon className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="flex flex-col">
          <span className="text-xl font-bold tracking-tight font-heading">PETAKEU</span>
          <span className="text-xs text-slate-500 dark:text-slate-400">Pendapatan daerah dalam satu peta</span>
        </span>
      </Link>
      <section className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">{title}</h1>
          {intro && <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">{intro}</p>}
        </div>
        {children}
      </section>
    </main>
  );
}
