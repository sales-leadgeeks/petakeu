import { useId, useMemo, useState } from "react";

import type { KeyboardEvent } from "react";

export interface ProvinceOption {
  id: string;
  name: string;
}

interface ProvinceMultiSelectProps {
  options: ProvinceOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** Accessible name of the listbox. */
  label?: string;
  /** State of the query that supplies `options`. */
  status?: "pending" | "error" | "success";
}

const EMPTY_MESSAGES = {
  pending: "Memuat daftar provinsi…",
  error: "Gagal memuat daftar provinsi. Muat ulang halaman untuk mencoba lagi.",
  success: "Provinsi tidak ditemukan."
} as const;

/** Searchable multi-select listbox: checkbox options, "Pilih semua" / "Kosongkan", selected-count chip. */
export function ProvinceMultiSelect({
  options,
  value,
  onChange,
  label = "Pilih provinsi untuk laporan",
  status = "success"
}: ProvinceMultiSelectProps) {
  const baseId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? options.filter((option) => option.name.toLowerCase().includes(needle)) : options;
  }, [options, query]);
  const selected = useMemo(() => new Set(value), [value]);
  const active = visible.length > 0 ? Math.min(activeIndex, visible.length - 1) : -1;
  const optionId = (index: number) => `${baseId}-opt-${index}`;

  const toggle = (id: string) => {
    onChange(selected.has(id) ? value.filter((item) => item !== id) : [...value, id]);
  };
  const selectAllVisible = () => {
    const merged = new Set(value);
    for (const option of visible) merged.add(option.id);
    onChange([...merged]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(Math.min(visible.length - 1, active + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(Math.max(0, active - 1));
    } else if (event.key === " " && active >= 0 && event.target === event.currentTarget) {
      event.preventDefault();
      toggle(visible[active].id);
    } else if (event.key === "Escape" && query) {
      event.preventDefault();
      setQuery("");
      setActiveIndex(0);
    }
  };

  return (
    <div className="mt-1 rounded-xl border border-slate-200 bg-white p-2 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Escape") onKeyDown(event);
          }}
          placeholder="Cari provinsi…"
          aria-label="Cari provinsi"
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-transparent px-2 py-1 text-xs outline-none focus:border-emerald-500 dark:border-slate-700"
        />
        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" role="status">
          {value.length} dipilih
        </span>
        <button type="button" onClick={selectAllVisible} disabled={visible.length === 0} className="text-[11px] font-bold text-emerald-700 hover:underline dark:text-emerald-400 disabled:opacity-40">
          Pilih semua
        </button>
        <button type="button" onClick={() => onChange([])} disabled={value.length === 0} className="text-[11px] font-bold text-slate-600 hover:underline dark:text-slate-300 disabled:opacity-40">
          Kosongkan
        </button>
      </div>
      {visible.length === 0 ? (
        <p role={status === "error" ? "alert" : "status"} className="mt-2 rounded-lg border border-slate-100 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
          {EMPTY_MESSAGES[status]}
        </p>
      ) : (
        <ul
          role="listbox"
          aria-label={label}
          aria-multiselectable="true"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          tabIndex={0}
          onKeyDown={onKeyDown}
          className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-slate-100 text-xs outline-none dark:border-slate-800 focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          {visible.map((option, index) => {
            const checked = selected.has(option.id);
            return (
              <li
                key={option.id}
                id={optionId(index)}
                role="option"
                aria-selected={checked}
                onClick={() => {
                  setActiveIndex(index);
                  toggle(option.id);
                }}
                className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 ${index === active ? "bg-emerald-50 dark:bg-emerald-950/60" : "hover:bg-slate-50 dark:hover:bg-slate-800"}`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-flex h-4 w-4 items-center justify-center rounded border text-[10px] font-bold leading-none ${checked ? "border-emerald-600 bg-emerald-700 text-white" : "border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800"}`}
                >
                  {checked ? "✓" : ""}
                </span>
                <span>{option.name}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
