import { useRef, type KeyboardEvent } from "react";

import { cn } from "../../lib/utils";

export interface SegmentedOption<V extends string> {
  value: V;
  label: string;
}

interface SegmentedToggleProps<V extends string> {
  /** Accessible name of the radio group. */
  label: string;
  options: readonly SegmentedOption<V>[];
  value: V;
  onChange: (value: V) => void;
  disabled?: boolean;
  /** Tooltip explaining why the group is disabled. */
  disabledReason?: string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Two-or-more-way switch as an ARIA radio group: one tab stop, arrow keys
 * (and Home/End) move and select, matching the WAI-ARIA radio pattern.
 */
export function SegmentedToggle<V extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  disabledReason,
  size = "md",
  className
}: SegmentedToggleProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );

  const select = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    refs.current[index]?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = options.length - 1;
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    if (next === null) return;
    event.preventDefault();
    select(next);
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      title={disabled ? disabledReason : undefined}
      className={cn(
        "inline-flex items-center rounded-full border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800",
        disabled && "opacity-60",
        className
      )}
    >
      {options.map((option, index) => {
        const checked = index === selectedIndex;
        return (
          <button
            key={option.value}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "rounded-full font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:cursor-not-allowed",
              size === "sm" ? "px-2.5 py-0.5 text-[10px]" : "min-h-9 px-3 py-1 text-xs",
              checked
                ? "bg-white text-emerald-800 shadow-xs dark:bg-slate-950 dark:text-emerald-300"
                : "text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
