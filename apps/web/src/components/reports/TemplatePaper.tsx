import { ImagePlus, X } from "lucide-react";
import { useId, useState, type ChangeEvent } from "react";

import { readLogoFile } from "../../lib/logo-file";
import { TextField, inputClass, secondaryButtonClass } from "../ui/form";

import type { ReportTemplateBranding } from "../../types/report-template";

interface TemplatePaperProps {
  branding: ReportTemplateBranding;
  onChange: (patch: Partial<ReportTemplateBranding>) => void;
}

/** Title, letterhead, signature and annexes. */
export function TemplatePaper({ branding, onChange }: TemplatePaperProps) {
  const [logoId, addressId] = [useId(), useId()];
  const [logoError, setLogoError] = useState<string | null>(null);
  const text = (field: Exclude<keyof ReportTemplateBranding, "includeAnnexes" | "logo" | "address">, label: string, placeholder?: string) => (
    <TextField label={label} value={branding[field]} maxLength={120} placeholder={placeholder} onChange={(event) => onChange({ [field]: event.target.value })} />
  );
  const pickLogo = async (event: ChangeEvent<HTMLInputElement>) => {
    const [file] = event.target.files ?? [];
    event.target.value = "";
    if (!file) return;
    try {
      onChange({ logo: await readLogoFile(file) });
      setLogoError(null);
    } catch (error) {
      setLogoError(error instanceof Error ? error.message : "Gambar tidak dapat dibaca.");
    }
  };
  const legend = "mb-3 text-sm font-bold text-slate-900 dark:text-slate-100";
  return (
    <div className="space-y-6">
      {text("documentTitle", "Judul laporan", "Laporan Penerimaan Daerah")}
      <fieldset className="space-y-3">
        <legend className={legend}>Kop surat</legend>
        {text("instansiName", "Nama instansi", "Mis. Badan Pengelola Keuangan dan Aset Daerah")}
        <div className="space-y-1.5">
          <label htmlFor={addressId} className="block text-sm font-semibold text-slate-700 dark:text-slate-300">Alamat dan kontak</label>
          <textarea id={addressId} rows={2} maxLength={240} value={branding.address} onChange={(event) => onChange({ address: event.target.value })} className={`${inputClass} h-auto py-2`} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {branding.logo && <img src={branding.logo} alt="Logo yang dipakai" className="h-14 w-14 rounded-lg border border-slate-200 bg-white object-contain p-1" />}
          <label htmlFor={logoId} className={`${secondaryButtonClass} cursor-pointer focus-within:ring-2 focus-within:ring-emerald-500`}>
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            {branding.logo ? "Ganti logo" : "Pilih logo"}
            <input id={logoId} type="file" accept="image/png,image/jpeg" onChange={(event) => void pickLogo(event)} className="sr-only" />
          </label>
          {branding.logo && (
            <button type="button" onClick={() => onChange({ logo: "" })} className={secondaryButtonClass}>
              <X className="h-4 w-4" aria-hidden="true" />
              Hapus logo
            </button>
          )}
        </div>
        {logoError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{logoError}</p>}
        {text("footer", "Catatan kaki setiap halaman")}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className={legend}>Tanda tangan</legend>
        <p className="text-xs text-slate-500 dark:text-slate-400">Tanggalnya mengikuti hari laporan dibuat. Kosongkan jabatan dan nama bila tidak perlu.</p>
        {text("city", "Kota", "Mis. Semarang")}
        {text("pejabatJabatan", "Jabatan", "Mis. Kepala Badan")}
        {text("pejabatName", "Nama pejabat")}
        {text("pejabatNIP", "NIP")}
      </fieldset>
      <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={branding.includeAnnexes} onChange={(event) => onChange({ includeAnnexes: event.target.checked })} className="mt-0.5 h-4 w-4 accent-emerald-700" />
        <span>
          <span className="block font-semibold">Sertakan lampiran</span>
          <span className="block text-xs text-slate-500 dark:text-slate-400">Rincian semua wilayah dan daftar yang belum lapor, di akhir laporan.</span>
        </span>
      </label>
    </div>
  );
}
