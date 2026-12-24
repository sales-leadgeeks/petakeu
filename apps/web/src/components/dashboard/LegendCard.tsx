import { useState } from "react";
import classNames from "clsx";
import { ChevronDown, ChevronUp, Layers } from "lucide-react";

import { ClassificationToggle } from "../map/ClassificationToggle";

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
  activeLabel?: string | null;
  /** Current classification; the Kuantil | Jenks switch renders only with `onClassificationChange`. */
  classification?: ClassificationMethod;
  onClassificationChange?: (method: ClassificationMethod) => void;
  /** Why the switch is disabled (e.g. public role has no values to reclassify). */
  classificationDisabledReason?: string | null;
}

export function LegendCard({
  items,
  onHoverItem,
  activeLabel,
  classification = "quantile",
  onClassificationChange,
  classificationDisabledReason
}: LegendCardProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (!items.length) {
    return null;
  }

  return (
    <div className="bg-white border border-slate-200/80 w-full max-w-sm rounded-3xl p-4 shadow-lg transition-all duration-300 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <p className="text-xs font-black uppercase tracking-wider text-slate-800 font-['Outfit'] dark:text-slate-100">{classification === "jenks" ? "Skala Jenks Pendapatan" : "Skala Kuantil Pendapatan"}</p>
        </div>
        <div className="flex items-center gap-2">
          {onClassificationChange && (
            <ClassificationToggle
              value={classification}
              onChange={onClassificationChange}
              disabled={Boolean(classificationDisabledReason)}
              disabledReason={classificationDisabledReason ?? undefined}
            />
          )}
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-900 transition dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white"
            aria-label={collapsed ? "Buka legenda" : "Tutup legenda"}
          >
            {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <ul className="mt-3 space-y-2">
          {items.map((item) => {
            const isActive = activeLabel === item.label;
            return (
              <li key={item.label}>
                <button
                  type="button"
                  onMouseEnter={() => onHoverItem?.(item)}
                  onFocus={() => onHoverItem?.(item)}
                  onMouseLeave={() => onHoverItem?.(null)}
                  onBlur={() => onHoverItem?.(null)}
                  className={classNames(
                    "flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-bold transition-all duration-200 border",
                    isActive
                      ? "bg-emerald-50 text-emerald-900 border-emerald-500 shadow-xs scale-[1.01] dark:bg-emerald-950/50 dark:text-emerald-200"
                      : "text-slate-700 bg-slate-50/80 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={classNames(
                        "h-3.5 w-3.5 rounded-full shadow-xs shrink-0 border",
                        item.classIndex === null ? "border-dashed border-slate-500" : "border-black/10"
                      )}
                      style={{
                        background: item.color
                      }}
                      aria-hidden
                    />
                    <span className="tracking-tight truncate font-['JetBrains_Mono'] text-[11px]">{item.label}</span>
                  </div>
                  {item.classIndex !== null && (
                    <span className="text-[10px] font-extrabold font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      {classification === "jenks" ? "K" : "Q"}{item.classIndex + 1}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

