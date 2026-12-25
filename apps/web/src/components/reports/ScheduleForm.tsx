import { useId, useState, type FormEvent, type ReactNode } from "react";

import { useCreateReportSchedule, useUpdateReportSchedule } from "../../hooks/useReportSchedules";
import { useRegions } from "../../hooks/useRegions";
import { useToast } from "../../hooks/useToast";
import { useAuth } from "../../lib/auth";
import { AMOUNT_BASIS_LABELS } from "../../lib/labels";
import { RevenueTypeSelect } from "../ui/RevenueTypeSelect";
import { Notice, TextField, inputClass, primaryButtonClass } from "../ui/form";

import { ProvinceMultiSelect } from "./ProvinceMultiSelect";
import { ReportContentSelect } from "./ReportContentSelect";
import { TIMEZONE_LABELS, WEEKDAYS, parseRecipients, recipientProblem } from "./schedule-utils";

import type { ReportAmountBasis } from "../../types/report";
import type { ReportSchedule, ReportScheduleInput, ScheduleTimezone } from "../../types/report-schedule";

const CRITERIA: Record<string, string> = {
  total: "Total setoran", average_monthly: "Rata-rata per bulan lapor", target_achievement: "Capaian target", growth: "Pertumbuhan", surplus: "Surplus terhadap target", deficit: "Defisit terhadap target"
};

const newSchedule = (email: string): ReportScheduleInput => ({
  name: "", cadence: "monthly", day: 5, time: "07:30", timezone: "Asia/Jakarta", recipients: email ? [email] : [], format: "pdf", regionIds: [], provinceIds: [], revenueTypes: [],
  rankingCriterion: "total", amountBasis: "gross", reportType: "full", templateId: null, enabled: true
});

function inputOf(schedule: ReportSchedule): ReportScheduleInput {
  const { id: _id, owner: _owner, nextRunAt: _next, lastRunAt: _last, lastStatus: _status, lastError: _error, templateName: _template, ...input } = schedule;
  return input;
}

interface ScheduleFormProps {
  /** Null for a new one. */
  schedule: ReportSchedule | null;
  /** Domains that reports may be sent to; empty means only the own address. */
  domains: string[];
  onDone: () => void;
}

export function ScheduleForm({ schedule, domains, onDone }: ScheduleFormProps) {
  const { user } = useAuth();
  const { addToast } = useToast();
  const provinces = useRegions({ level: "province" });
  const [input, setInput] = useState<ReportScheduleInput>(() => (schedule ? inputOf(schedule) : newSchedule(user?.email ?? "")));
  const [recipients, setRecipients] = useState(input.recipients.join("\n"));
  const [problem, setProblem] = useState<string | null>(null);
  const [create, update] = [useCreateReportSchedule(), useUpdateReportSchedule()];
  const pending = create.isPending || update.isPending;
  const change = (patch: Partial<ReportScheduleInput>) => {
    setInput((current) => ({ ...current, ...patch }));
    setProblem(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const addresses = parseRecipients(recipients);
    const wrong = recipientProblem(addresses);
    if (wrong) return setProblem(wrong);
    const complete = { ...input, name: input.name.trim(), recipients: addresses };
    const outcome = {
      onSuccess: () => {
        addToast("success", schedule ? "Jadwal tersimpan" : "Jadwal dibuat");
        onDone();
      },
      onError: (error: Error) => setProblem(error.message)
    };
    if (schedule) update.mutate({ id: schedule.id, input: complete }, outcome);
    else create.mutate(complete, outcome);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <TextField label="Nama jadwal" required maxLength={120} value={input.name} placeholder="Mis. Rekap bulanan pimpinan" onChange={(event) => change({ name: event.target.value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Frekuensi" value={input.cadence} onChange={(value) => change({ cadence: value as ReportScheduleInput["cadence"], day: value === "weekly" ? 1 : 5 })} options={{ monthly: "Bulanan", weekly: "Mingguan" }} />
        {input.cadence === "weekly" ? (
          <Select label="Hari" value={String(input.day)} onChange={(value) => change({ day: Number(value) })} options={Object.fromEntries(WEEKDAYS.map((name, index) => [String(index + 1), name]))} />
        ) : (
          <Select
            label="Tanggal" value={String(input.day)} onChange={(value) => change({ day: Number(value) })} options={Object.fromEntries(Array.from({ length: 31 }, (_, index) => [String(index + 1), String(index + 1)]))}
            hint={input.day > 28 ? "Pada bulan yang lebih pendek: hari terakhir." : undefined}
          />
        )}
        <TextField label="Jam" type="time" required value={input.time} onChange={(event) => change({ time: event.target.value })} />
        <Select label="Zona waktu" value={input.timezone} onChange={(value) => change({ timezone: value as ScheduleTimezone })} options={TIMEZONE_LABELS} />
      </div>
      <Field label="Penerima" hint={domains.length === 0 ? "Untuk saat ini hanya alamat surel pemilik jadwal. Pengelola server dapat mengizinkan domain lain." : `Satu alamat per baris, paling banyak 20. Selain alamat pemilik jadwal, hanya domain ${domains.join(", ")}.`}>
        {(id, hintId) => (
          <textarea
            id={id} aria-describedby={hintId} rows={3} value={recipients} spellCheck={false} autoCapitalize="none" className={`${inputClass} h-auto py-2.5`}
            onChange={(event) => { setRecipients(event.target.value); setProblem(null); }}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Format" value={input.format} onChange={(value) => change({ format: value as "pdf" | "excel" })} options={{ pdf: "PDF", excel: "Excel" }} />
        <ReportContentSelect
          label="Isi laporan" labelClassName="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-300" className={inputClass}
          value={{ reportType: input.reportType, templateId: input.templateId }} onChange={change}
        />
        <Select label="Peringkat menurut" value={input.rankingCriterion} onChange={(value) => change({ rankingCriterion: value })} options={CRITERIA} />
        <Select label="Basis nominal" value={input.amountBasis} onChange={(value) => change({ amountBasis: value as ReportAmountBasis })} options={AMOUNT_BASIS_LABELS} />
        <RevenueTypeSelect value={input.revenueTypes} onChange={(revenueTypes) => change({ revenueTypes })} className="sm:col-span-2" />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">Provinsi</p>
        <ProvinceMultiSelect
          label="Pilih provinsi untuk jadwal" status={provinces.status} options={(provinces.data ?? []).map((province) => ({ id: province.id, name: province.name }))}
          value={input.provinceIds} onChange={(ids) => change({ provinceIds: ids, regionIds: ids })}
        />
        <p className="text-xs text-slate-500 dark:text-slate-400">Kosongkan untuk semua wilayah yang boleh Anda lihat pada saat laporan dibuat.</p>
      </div>
      <label className="flex min-h-11 items-center gap-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={input.enabled} onChange={(event) => change({ enabled: event.target.checked })} className="h-4 w-4 accent-emerald-700" />
        Jadwal aktif
      </label>
      {problem && <Notice tone="error">{problem}</Notice>}
      <button type="submit" disabled={pending} className={primaryButtonClass}>{pending ? "Menyimpan…" : "Simpan jadwal"}</button>
    </form>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700 dark:text-slate-300">{label}</label>
      {children(id, hintId)}
      {hint && <p id={hintId} className="text-xs leading-5 text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

interface SelectProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Record<string, string>;
  hint?: string;
}

function Select({ label, value, onChange, options, hint }: SelectProps) {
  return (
    <Field label={label} hint={hint}>
      {(id, hintId) => (
        <select id={id} aria-describedby={hintId} value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}>
          {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
      )}
    </Field>
  );
}
