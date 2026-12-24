import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import { cn } from "../../lib/utils";

import type { ReactNode } from "react";
import type { SortDirection, SortState } from "../../lib/table";

interface SortableHeaderProps<K extends string> {
  label: ReactNode;
  sortKey: K;
  sort: SortState<K>;
  onSort: (key: K, firstDir?: SortDirection) => void;
  /** Direction applied on the first click (numbers usually start descending). */
  firstDir?: SortDirection;
  align?: "left" | "center" | "right";
  className?: string;
  buttonClassName?: string;
}

/** `<th>` with a sort button and `aria-sort`; click toggles ascending/descending. */
export function SortableHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  firstDir = "asc",
  align = "left",
  className,
  buttonClassName
}: SortableHeaderProps<K>) {
  const active = sort.key === sortKey;
  const ariaSort = active ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={ariaSort} className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey, firstDir)}
        className={cn(
          "inline-flex items-center gap-1 rounded uppercase tracking-[inherit] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40",
          align === "right" && "ml-auto flex-row-reverse",
          align === "center" && "mx-auto",
          active ? "text-slate-800 dark:text-slate-100" : "hover:text-slate-700 dark:hover:text-slate-200",
          buttonClassName
        )}
      >
        <span>{label}</span>
        <Icon className={cn("h-3 w-3 shrink-0", !active && "opacity-40")} aria-hidden="true" />
      </button>
    </th>
  );
}
