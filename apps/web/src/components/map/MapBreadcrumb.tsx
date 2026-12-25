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
const linkClass = "rounded font-semibold text-emerald-800 underline underline-offset-4 decoration-emerald-800/30 hover:decoration-current dark:text-emerald-300 dark:decoration-emerald-300/40";

/** Where the map is: Indonesia, one province, one kabupaten/kota. */
export function MapBreadcrumb({ level, parentName, regionName, onShowLevel, onClearRegion }: MapBreadcrumbProps) {
  const steps = [
    { name: "Indonesia", onClick: parentName ? () => onShowLevel(1) : regionName ? onClearRegion : undefined },
    ...(parentName ? [{ name: parentName, onClick: regionName ? onClearRegion : undefined }] : []),
    ...(regionName ? [{ name: regionName, onClick: undefined }] : [])
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <nav aria-label="Wilayah pada peta">
        <ol className="flex flex-wrap items-center gap-1 text-sm text-(--ink)/80">
          {steps.map(({ name, onClick }, index) => (
            <li key={name} className="flex items-center gap-1">
              {index > 0 && <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />}
              {onClick ? <button type="button" onClick={onClick} className={linkClass}>{name}</button> : <span aria-current="location" className="font-bold text-(--ink)">{name}</span>}
            </li>
          ))}
        </ol>
      </nav>
      {!parentName && <SegmentedToggle label="Tingkat wilayah" options={LEVELS} value={String(level) as "1" | "2"} onChange={(value) => onShowLevel(Number(value) as 1 | 2)} size="sm" />}
    </div>
  );
}
