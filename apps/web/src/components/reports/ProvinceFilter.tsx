import * as Popover from "@radix-ui/react-popover";
import { ChevronDown } from "lucide-react";

import { ProvinceMultiSelect, type ProvinceOption } from "./ProvinceMultiSelect";

interface ProvinceFilterProps {
  options: ProvinceOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  status?: "pending" | "error" | "success";
  className?: string;
}

/** Provinces to filter by, behind a button that names them; none chosen means all. */
export function ProvinceFilter({ options, value, onChange, status, className = "" }: ProvinceFilterProps) {
  const names = value.map((id) => options.find((option) => option.id === id)?.name).filter(Boolean);
  const summary = value.length === 0 ? "Semua provinsi" : names.length === 1 && value.length === 1 ? names[0] : `${value.length} provinsi`;
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={`Provinsi: ${summary}`} className={`flex items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${className}`}>
        <span className="truncate">{summary}</span>
        <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={12} aria-label="Pilih provinsi" className="z-50 w-[min(24rem,calc(100vw-1.5rem))] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <ProvinceMultiSelect options={options} value={value} onChange={onChange} status={status} label="Pilih provinsi" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
