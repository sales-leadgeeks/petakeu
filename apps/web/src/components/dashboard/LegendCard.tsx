import { useLayoutEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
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
  /** Class of the region that is described below; undefined when there is none. */
  current?: number | null;
  /** Current classification; the Kuantil | Jenks switch renders only with `onClassificationChange`. */
  classification?: ClassificationMethod;
  onClassificationChange?: (method: ClassificationMethod) => void;
  /** Why the switch is disabled (e.g. public role has no values to reclassify). */
  classificationDisabledReason?: string | null;
}

/**
 * The classes of the map, lowest first. Pointing at one, or tapping it, shows
 * only its regions. The lit tile lies under the class that is pointed at, or
 * else under that of the described region, and glides from one to the other.
 */
export function LegendCard({ items, onHoverItem, active, current, classification = "quantile", onClassificationChange, classificationDisabledReason }: LegendCardProps) {
  const list = useRef<HTMLUListElement>(null);
  const [tile, setTile] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const lit = items.findIndex((item) => item.classIndex === (active ? active.classIndex : current));

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      const row = lit < 0 ? undefined : element.querySelectorAll<HTMLElement>("li")[lit];
      setTile(row ? { x: row.offsetLeft, y: row.offsetTop, width: row.offsetWidth, height: row.offsetHeight } : null);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [lit, items]);

  if (!items.length) return null;
  return (
    <section aria-labelledby="map-legend-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h3 id="map-legend-heading" className="font-heading text-lg font-bold">Legenda</h3>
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
      <div className="relative mt-3">
        {tile && (
          <span
            className="is-lit lit-tile absolute left-0 top-0 rounded-2xl"
            style={{ width: tile.width, height: tile.height, transform: `translate(${tile.x}px, ${tile.y}px)` }}
            aria-hidden="true"
          />
        )}
        <ul ref={list} className="grid grid-cols-1 gap-0.5 min-[420px]:grid-cols-2 lg:grid-cols-1">
          {items.map((item, index) => (
            <li key={item.classIndex ?? "none"}>
              <button
                type="button"
                aria-current={index === lit || undefined}
                onMouseEnter={() => onHoverItem?.(item)}
                onFocus={() => onHoverItem?.(item)}
                onMouseLeave={() => onHoverItem?.(null)}
                onBlur={() => onHoverItem?.(null)}
                className={cn("relative flex min-h-9 w-full items-center gap-3 rounded-2xl px-3 py-1.5 text-left text-sm", index === lit ? "font-bold text-white" : "font-medium text-white/85 hover:text-white")}
              >
                <span className="h-5 w-7 shrink-0 rounded-md shadow-[inset_0_1px_0_rgb(255_255_255/.55),0_0_0_1px_rgb(255_255_255/.45)]" style={{ background: item.classIndex === null ? UNREPORTED_PATTERN : item.color }} aria-hidden="true" />
                <span className="tabular-nums">{item.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
