import type { Page } from "../../lib/table";

interface TablePaginationProps {
  page: Pick<Page<unknown>, "page" | "pageCount" | "total" | "start" | "end">;
  onPageChange: (page: number) => void;
  label?: string;
}

/** "Menampilkan a–b dari n" with Sebelumnya/Berikutnya controls. */
export function TablePagination({ page, onPageChange, label = "Navigasi halaman tabel" }: TablePaginationProps) {
  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400" aria-label={label}>
      <p aria-live="polite">
        Menampilkan {page.start}–{page.end} dari {page.total}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(page.page - 1)}
          disabled={page.page <= 1}
          className="rounded-full border border-slate-200 bg-white px-3 py-1 font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Sebelumnya
        </button>
        <span className="font-semibold">
          {page.page}/{page.pageCount}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page.page + 1)}
          disabled={page.page >= page.pageCount}
          className="rounded-full border border-slate-200 bg-white px-3 py-1 font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Berikutnya
        </button>
      </div>
    </nav>
  );
}
