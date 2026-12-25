/** Section kinds a report template can contain (Report Builder). */
export type ReportSectionType =
  | "executive-summary"
  | "heatmap-snapshot"
  | "regions"
  | "top-10-rank"
  | "monthly"
  | "fiscal-gap-analysis"
  | "missing"
  | "custom-text";

export interface ReportSection {
  id: string;
  type: ReportSectionType;
  title: string;
  /** Only for `custom-text`. */
  text?: string;
}

/** Letterhead, signature and annexes. Empty text: left out. */
export interface ReportTemplateBranding {
  documentTitle: string;
  instansiName: string;
  address: string;
  /** Data URI of a PNG or JPEG. */
  logo: string;
  footer: string;
  /** Before the date above the signature. */
  city: string;
  pejabatJabatan: string;
  pejabatName: string;
  pejabatNIP: string;
  /** Adds the figures of every region and the list of missing reports at the end. */
  includeAnnexes: boolean;
}

/** Shared report template (`report_templates`; `layout_config` ⇄ `layout`, `branding_config` ⇄ `branding`). */
export interface ReportTemplate {
  id: string;
  name: string;
  description: string | null;
  layout: ReportSection[];
  branding: ReportTemplateBranding;
  isDefault: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the list gives; the rest comes with the single template. */
export type ReportTemplateSummary = Pick<ReportTemplate, "id" | "name" | "description" | "isDefault" | "updatedAt">;

export type ReportTemplateInput = Pick<ReportTemplate, "name" | "description" | "layout" | "branding">;
