import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";

import { comparisonGap } from "../../lib/comparison";
import { formatPercent } from "../analytics/analytics-utils";

import type { Comparison } from "../../types/comparison";

interface ChangeValueProps {
  value: Comparison | null | undefined;
  className?: string;
  /** Say why there is no figure, instead of only on hover. */
  explain?: boolean;
}

/** A change in percent with its direction as sign and arrow, or why there is none. */
export function ChangeValue({ value, className = "", explain = false }: ChangeValueProps) {
  if (!value || value.percentage === null) {
    const gap = value ? comparisonGap(value) : null;
    return explain && gap ? <span className={className}>{gap}</span> : <span className={className} title={gap ?? undefined}>—{gap && <span className="sr-only"> ({gap})</span>}</span>;
  }
  const { percentage } = value;
  const Arrow = percentage > 0 ? ArrowUp : percentage < 0 ? ArrowDown : ArrowRight;
  const tone = percentage > 0 ? "text-emerald-700 dark:text-emerald-400" : percentage < 0 ? "text-rose-700 dark:text-rose-400" : "text-slate-600 dark:text-slate-300";
  return (
    <span className={`inline-flex items-center gap-0.5 whitespace-nowrap tabular-nums ${tone} ${className}`}>
      <Arrow className="h-3 w-3 shrink-0" aria-hidden="true" />
      {formatPercent(percentage, true)}
    </span>
  );
}
