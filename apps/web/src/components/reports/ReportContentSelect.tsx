import { useId } from "react";

import { hasMinimumRouteRole } from "../../config/routes";
import { useReportTemplates } from "../../hooks/useReportTemplates";
import { useAuth } from "../../lib/auth";

import { REPORT_TYPE_LABELS } from "./report-job-utils";

import type { ReportType } from "../../types/report";

export interface ReportContent {
  reportType: ReportType;
  /** Decides the contents instead of the type. */
  templateId: string | null;
}

interface ReportContentSelectProps {
  label: string;
  value: ReportContent;
  onChange: (value: ReportContent) => void;
  labelClassName: string;
  className: string;
}

/** A standard report, or one of the agency's templates (operators and administrators). */
export function ReportContentSelect({ label, value, onChange, labelClassName, className }: ReportContentSelectProps) {
  const id = useId();
  const { role } = useAuth();
  const templates = useReportTemplates({ enabled: hasMinimumRouteRole(role, "operator") });
  const list = templates.data ?? [];
  const known = value.templateId === null || list.some((template) => template.id === value.templateId);
  return (
    <div>
      <label htmlFor={id} className={labelClassName}>{label}</label>
      <select
        id={id}
        value={value.templateId ? `template:${value.templateId}` : value.reportType}
        onChange={({ target }) => onChange(target.value.startsWith("template:") ? { ...value, templateId: target.value.slice(9) } : { reportType: target.value as ReportType, templateId: null })}
        className={className}
      >
        <optgroup label="Standar">
          {Object.entries(REPORT_TYPE_LABELS).map(([type, text]) => <option key={type} value={type}>{text}</option>)}
        </optgroup>
        {(list.length > 0 || !known) && (
          <optgroup label="Templat">
            {list.map((template) => <option key={template.id} value={`template:${template.id}`}>{template.name}</option>)}
            {!known && <option value={`template:${value.templateId}`}>{templates.isLoading ? "Memuat templat…" : "Templat yang sudah dihapus"}</option>}
          </optgroup>
        )}
      </select>
    </div>
  );
}
