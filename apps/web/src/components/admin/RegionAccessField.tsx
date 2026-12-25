import { X } from "lucide-react";
import { useMemo, useState } from "react";

import { useRegions } from "../../hooks/useRegions";
import { inputClass } from "../ui/form";

import type { ScopeRegion } from "../../types/scope";

/** `null`: all regions. Otherwise the chosen provinces and kabupaten/kota. */
export type RegionAccess = ScopeRegion[] | null;

const chipClass =
  "inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 py-0.5 pl-2.5 pr-1 text-xs font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200";
const optionClass = "flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800";

/** Chooses between all regions and a list of them. An empty list is not a choice, so callers must refuse it. */
export function RegionAccessField({ value, onChange, legend = "Wilayah kerja" }: { value: RegionAccess; onChange: (value: RegionAccess) => void; legend?: string }) {
  const [search, setSearch] = useState("");
  const regions = useRegions({ pageSize: 1000 }, { enabled: value !== null });
  const selected = new Set(value?.map((region) => region.regionId));

  const provinceNames = useMemo(
    () => new Map(regions.data?.filter((region) => region.level === "province").map((region) => [region.id, region.name])),
    [regions.data]
  );
  const matches = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (regions.data ?? [])
      .filter((region) => (needle ? region.name.toLowerCase().includes(needle) : region.level === "province"))
      .sort((a, b) => Number(b.level === "province") - Number(a.level === "province") || a.name.localeCompare(b.name, "id"))
      .slice(0, 60);
  }, [regions.data, search]);

  const toggle = (region: ScopeRegion) => {
    const current = value ?? [];
    onChange(selected.has(region.regionId) ? current.filter((item) => item.regionId !== region.regionId) : [...current, region]);
  };

  return (
    <fieldset className="space-y-3">
      <legend className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">{legend}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700 dark:text-slate-300">
        <label className="flex items-center gap-2">
          <input type="radio" name="region-access" checked={value === null} onChange={() => onChange(null)} />
          Semua wilayah
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="region-access" checked={value !== null} onChange={() => value === null && onChange([])} />
          Wilayah tertentu
        </label>
      </div>
      {value !== null && (
        <div className="space-y-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-700">
          {value.length === 0 ? (
            <p className="text-xs text-amber-800 dark:text-amber-300">Pilih minimal satu provinsi atau kabupaten/kota.</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5" aria-label="Wilayah terpilih">
              {value.map((region) => (
                <li key={region.regionId} className={chipClass}>
                  {region.name}
                  <button type="button" onClick={() => toggle(region)} aria-label={`Hapus ${region.name}`} className="rounded-full p-1 hover:bg-emerald-100 dark:hover:bg-emerald-900">
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <input
            type="search"
            aria-label="Cari wilayah"
            placeholder="Cari provinsi atau kabupaten/kota…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className={inputClass}
          />
          {regions.isError ? (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">Daftar wilayah gagal dimuat: {regions.error.message}</p>
          ) : (
            <div className="grid max-h-52 gap-0.5 overflow-y-auto sm:grid-cols-2">
              {matches.map((region) => {
                const province = region.level === "regency" && region.parentId ? provinceNames.get(region.parentId) : undefined;
                return (
                  <label key={region.id} className={optionClass}>
                    <input
                      type="checkbox"
                      checked={selected.has(region.id)}
                      onChange={() => toggle({ regionId: region.id, name: region.name, level: region.level === "province" ? 1 : 2 })}
                    />
                    <span>
                      {region.name}
                      {province && <span className="block text-xs text-slate-500 dark:text-slate-400">{province}</span>}
                    </span>
                  </label>
                );
              })}
              {matches.length === 0 && <p className="p-2 text-xs text-slate-500 dark:text-slate-400">{regions.isPending ? "Memuat wilayah…" : "Tidak ada wilayah yang cocok."}</p>}
            </div>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">Memilih provinsi mencakup semua kabupaten/kota di dalamnya.</p>
        </div>
      )}
    </fieldset>
  );
}
