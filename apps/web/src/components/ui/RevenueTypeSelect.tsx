import { useRevenueTypes } from "../../hooks/useRevenueTypes";
import { cn } from "../../lib/utils";

interface RevenueTypeSelectProps {
  /** Selected codes; empty means every type. */
  value: string[];
  onChange: (types: string[]) => void;
  className?: string;
  /** Hide the visible label where the select sits in a toolbar. */
  labelHidden?: boolean;
}

/** Filter by one revenue type or all of them. A link may select several; they stay until the user picks again. */
export function RevenueTypeSelect({ value, onChange, className, labelHidden = false }: RevenueTypeSelectProps) {
  const { data: types = [] } = useRevenueTypes();
  const selected = value.join(",");
  const several = value.length > 1;
  return (
    <label className={cn("text-xs font-bold text-slate-700 dark:text-slate-200", className)}>
      <span className={labelHidden ? "sr-only" : undefined}>Jenis penerimaan</span>
      <select
        value={selected}
        onChange={(event) => onChange(event.target.value ? event.target.value.split(",") : [])}
        className={cn(
          labelHidden
            ? "ls-well ls-pill well-select min-h-11 w-full text-sm font-semibold text-(--ink)"
            : "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900"
        )}
      >
        <option value="">Semua jenis</option>
        {several && <option value={selected}>{value.length} jenis dipilih</option>}
        {/* Keep a type from the URL selectable while the list loads. */}
        {!several && selected && !types.some((type) => type.code === selected) && <option value={selected}>{selected}</option>}
        {types.map((type) => (
          <option key={type.code} value={type.code}>
            {type.name}
          </option>
        ))}
      </select>
    </label>
  );
}
