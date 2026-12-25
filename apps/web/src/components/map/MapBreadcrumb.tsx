import { ChevronRight } from "lucide-react";

import { SegmentedToggle } from "./SegmentedToggle";

interface MapBreadcrumbProps {
  level: 1 | 2;
  /** The province that is open. */
  parentName: string | null;
  regionName: string | null;
  onShowLevel: (level: 1 | 2) => void;
  onClearRegion: () => void;
}

const LEVELS = [{ value: "1", label: "Provinsi" }, { value: "2", label: "Kabupaten/Kota" }] as const;
const linkClass = "rounded font-semibold text-emerald-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-emerald-400";

/** Where the map is: Indonesia, one province, one kabupaten/kota. */
export function MapBreadcrumb({ level, parentName, regionName, onShowLevel, onClearRegion }: MapBreadcrumbProps) {
  const steps = [
    { name: "Indonesia", onClick: parentName ? () => onShowLevel(1) : regionName ? onClearRegion : undefined },
    ...(parentName ? [{ name: parentName, onClick: regionName ? onClearRegion : undefined }] : []),
    ...(regionName ? [{ name: regionName, onClick: undefined }] : [])
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav aria-label="Wilayah pada peta">
        <ol className="flex flex-wrap items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
          {steps.map(({ name, onClick }, index) => (
            <li key={name} className="flex items-center gap-1">
              {index > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />}
              {onClick ? <button type="button" onClick={onClick} className={linkClass}>{name}</button> : <span aria-current="location" className="font-bold text-slate-900 dark:text-slate-100">{name}</span>}
            </li>
          ))}
        </ol>
      </nav>
      {!parentName && <SegmentedToggle label="Tingkat wilayah" options={LEVELS} value={String(level) as "1" | "2"} onChange={(value) => onShowLevel(Number(value) as 1 | 2)} size="sm" />}
    </div>
  );
}
