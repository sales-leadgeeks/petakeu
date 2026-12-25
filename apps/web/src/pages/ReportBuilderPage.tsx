import { FilePlus2, Plus, Save } from "lucide-react";
import { useMemo, useState } from "react";

import { TemplateLibrary } from "../components/reports/TemplateLibrary";
import { TemplatePaper } from "../components/reports/TemplatePaper";
import { TemplatePreview } from "../components/reports/TemplatePreview";
import { MAX_SECTIONS, SECTION_CHOICES, TemplateSections, newSection } from "../components/reports/TemplateSections";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { TextField, primaryButtonClass, secondaryButtonClass } from "../components/ui/form";
import { useReportTemplateMutations, useReportTemplates } from "../hooks/useReportTemplates";
import { useToast } from "../hooks/useToast";

import type { ReportTemplate, ReportTemplateBranding, ReportTemplateInput } from "../types/report-template";

const NAME_MAX_LENGTH = 80;
const DESCRIPTION_MAX_LENGTH = 500;

const EMPTY_BRANDING: ReportTemplateBranding = {
  documentTitle: "", instansiName: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", pejabatName: "", pejabatNIP: "", includeAnnexes: true
};
const newTemplate = (): ReportTemplateInput => ({
  name: "", description: null, layout: (["executive-summary", "heatmap-snapshot", "top-10-rank"] as const).map(newSection), branding: EMPTY_BRANDING
});
const inputOf = ({ name, description, layout, branding }: ReportTemplate): ReportTemplateInput => ({ name, description, layout, branding: { ...EMPTY_BRANDING, ...branding } });
const cardClass = "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 dark:border-slate-800 dark:bg-slate-900";
const headingClass = "mb-3 text-base font-bold text-slate-900 dark:text-slate-100";

/** Templates decide what PDF and Excel reports contain, in which order, and on whose paper. */
export function ReportBuilderPage() {
  const { addToast } = useToast();
  const templates = useReportTemplates();
  const { create, update, remove } = useReportTemplateMutations();
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [draft, setDraft] = useState(newTemplate);
  const [saved, setSaved] = useState(draft);
  const [next, setNext] = useState<{ template: ReportTemplate | null } | null>(null);
  const saving = create.isPending || update.isPending;
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const change = (patch: Partial<ReportTemplateInput>) => setDraft((current) => ({ ...current, ...patch }));
  const preview = useMemo(() => ({ layout: draft.layout, branding: draft.branding }), [draft.layout, draft.branding]);

  const open = (template: ReportTemplate | null) => {
    const input = template ? inputOf(template) : newTemplate();
    setTemplateId(template?.id ?? null);
    setDraft(input);
    setSaved(input);
    setNext(null);
    if (template) addToast("info", `Templat "${template.name}" dimuat.`);
  };
  /** Asks first when something would be lost. */
  const leaveFor = (template: ReportTemplate | null) => (changed ? setNext({ template }) : open(template));

  const save = async () => {
    const name = draft.name.trim();
    if (!name) return addToast("error", "Nama templat wajib diisi sebelum menyimpan.");
    if (draft.layout.some((section) => !section.title.trim())) return addToast("error", "Setiap bagian memerlukan judul.");
    const input = { ...draft, name, description: draft.description?.trim() || null };
    try {
      const result = templateId ? await update.mutateAsync({ id: templateId, input }) : await create.mutateAsync(input);
      setTemplateId(result.id);
      setDraft(input);
      setSaved(input);
      addToast("success", `Templat "${result.name}" tersimpan. Pilih di halaman Laporan untuk memakainya.`);
    } catch (error) {
      addToast("error", error instanceof Error && error.message ? error.message : "Gagal menyimpan templat.");
    }
  };

  const removeTemplate = async (template: ReportTemplate) => {
    try {
      await remove.mutateAsync(template.id);
      if (template.id === templateId) open(null);
      addToast("success", `Templat "${template.name}" dihapus.`);
    } catch (error) {
      addToast("error", error instanceof Error && error.message ? error.message : "Gagal menghapus templat.");
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-12">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Penyusun templat laporan</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Templat menentukan isi, urutan, kop surat, dan tanda tangan laporan PDF dan Excel. Operator dan admin memilihnya saat membuat laporan atau jadwal.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {changed && <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">Belum disimpan</span>}
          <button type="button" onClick={() => leaveFor(null)} className={secondaryButtonClass}>
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            Templat baru
          </button>
          <button type="button" onClick={() => void save()} disabled={saving} className={primaryButtonClass}>
            <Save className="h-4 w-4" aria-hidden="true" />
            {saving ? "Menyimpan…" : "Simpan templat"}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-5">
          <TemplateLibrary query={templates} activeId={templateId} onLoad={leaveFor} onDelete={removeTemplate} deletePending={remove.isPending} />
          <section className={cardClass} aria-labelledby="template-identity">
            <h2 id="template-identity" className={headingClass}>{templateId ? "Sunting templat" : "Templat baru"}</h2>
            <div className="space-y-3">
              <TextField label="Nama templat" required maxLength={NAME_MAX_LENGTH} value={draft.name} placeholder="Mis. Laporan Bulanan Standar" onChange={(event) => change({ name: event.target.value })} />
              <TextField label="Deskripsi templat" maxLength={DESCRIPTION_MAX_LENGTH} value={draft.description ?? ""} onChange={(event) => change({ description: event.target.value })} />
            </div>
          </section>
          <section className={cardClass} aria-labelledby="template-sections">
            <h2 id="template-sections" className={headingClass}>Isi laporan</h2>
            <TemplateSections sections={draft.layout} onChange={(layout) => change({ layout })} />
            <h3 className="mb-2 mt-4 text-sm font-semibold text-slate-700 dark:text-slate-300">Tambah bagian</h3>
            <div className="flex flex-wrap gap-2">
              {SECTION_CHOICES.map(({ type, label, about }) => (
                <button
                  key={type}
                  type="button"
                  title={about}
                  disabled={draft.layout.length >= MAX_SECTIONS}
                  onClick={() => change({ layout: [...draft.layout, newSection(type)] })}
                  className="inline-flex min-h-9 items-center gap-1 rounded-full border border-slate-300 px-3 text-xs font-bold text-slate-700 hover:border-emerald-500 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-emerald-950/40"
                >
                  <Plus className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </section>
          <section className={cardClass} aria-labelledby="template-paper">
            <h2 id="template-paper" className={headingClass}>Kop surat dan tanda tangan</h2>
            <TemplatePaper branding={draft.branding} onChange={(patch) => change({ branding: { ...draft.branding, ...patch } })} />
          </section>
        </div>
        <div className="lg:sticky lg:top-4">
          <TemplatePreview template={preview} />
        </div>
      </div>
      <ConfirmDialog
        open={next !== null}
        title="Buang perubahan?"
        description="Perubahan pada templat ini belum disimpan."
        confirmLabel="Buang"
        cancelLabel="Lanjut menyunting"
        onCancel={() => setNext(null)}
        onConfirm={() => next && open(next.template)}
      />
    </div>
  );
}
