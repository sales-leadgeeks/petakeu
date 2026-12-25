import classNames from "clsx";

import { ClassificationToggle } from "../map/ClassificationToggle";
import { UNREPORTED_PATTERN } from "../map/region-stat";
import { Term } from "../ui/Term";

import type { ClassificationMethod } from "../../lib/classify";

export interface LegendItem {
  label: string;
  color: string;
  range?: [number, number];
  /** Class this item represents (choropleth `classIndex`); null for regions without a report. */
  classIndex: number | null;
}

interface LegendCardProps {
  items: LegendItem[];
  onHoverItem?: (item: LegendItem | null) => void;
  /** The class that is pointed at. */
  active?: LegendItem | null;
  /** Current classification; the Kuantil | Jenks switch renders only with `onClassificationChange`. */
  classification?: ClassificationMethod;
  onClassificationChange?: (method: ClassificationMethod) => void;
  /** Why the switch is disabled (e.g. public role has no values to reclassify). */
  classificationDisabledReason?: string | null;
}

/** The classes of the map, lowest first. Pointing at one, or tapping it, shows only its regions. */
export function LegendCard({ items, onHoverItem, active, classification = "quantile", onClassificationChange, classificationDisabledReason }: LegendCardProps) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="map-legend-heading" className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h3 id="map-legend-heading" className="text-sm font-bold text-slate-900 dark:text-slate-100">Legenda</h3>
          <Term id="kuantil" />
        </div>
        {onClassificationChange && (
          <ClassificationToggle
            value={classification}
            onChange={onClassificationChange}
            disabled={Boolean(classificationDisabledReason)}
            disabledReason={classificationDisabledReason ?? undefined}
          />
        )}
      </div>
      <ul className="mt-2 grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-1">
        {items.map((item) => (
          <li key={item.classIndex ?? "none"}>
            <button
              type="button"
              onMouseEnter={() => onHoverItem?.(item)}
              onFocus={() => onHoverItem?.(item)}
              onMouseLeave={() => onHoverItem?.(null)}
              onBlur={() => onHoverItem?.(null)}
              className={classNames(
                "flex min-h-8 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
                active?.classIndex === item.classIndex ? "bg-emerald-50 font-bold text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100" : "text-slate-700 dark:text-slate-200"
              )}
            >
              <span className="h-4 w-6 shrink-0 rounded-sm border border-slate-500/40" style={{ background: item.classIndex === null ? UNREPORTED_PATTERN : item.color }} aria-hidden="true" />
              <span className="tabular-nums">{item.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
