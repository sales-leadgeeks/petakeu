import { Copy } from "lucide-react";

import { useToast } from "../../hooks/useToast";

import { SidePanel } from "./SidePanel";
import { Notice, TextField, primaryButtonClass } from "./form";

interface CopyPanelProps {
  title: string;
  description?: string;
  /** What to do with it, and that it is not shown again. */
  note: string;
  label: string;
  value: string;
  onClose: () => void;
}

/** Shows a secret once, to be copied. */
export function CopyPanel({ title, description, note, label, value, onClose }: CopyPanelProps) {
  const { addToast } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      addToast("success", `${label} disalin`);
    } catch {
      addToast("error", `${label} tidak dapat disalin otomatis. Pilih teksnya lalu salin`);
    }
  };
  return (
    <SidePanel title={title} description={description} onClose={onClose}>
      <Notice tone="info">{note}</Notice>
      <TextField label={label} readOnly value={value} onFocus={(event) => event.target.select()} />
      <button type="button" onClick={() => void copy()} className={primaryButtonClass}>
        <Copy className="h-4 w-4" aria-hidden="true" />
        Salin {label.toLowerCase()}
      </button>
    </SidePanel>
  );
}
