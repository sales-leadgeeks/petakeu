import { useMemo, useState, type FormEvent } from "react";
import { Percent } from "lucide-react";

import { formatPeriod } from "../../components/analytics/analytics-utils";
import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../../components/ui/QueryState";
import { Rupiah } from "../../components/ui/Rupiah";
import { useEndFiscalRule, useFiscalRules, usePreviewFiscalRule, useSaveFiscalRule } from "../../hooks/useFiscalRules";
import { useRegions } from "../../hooks/useRegions";
import { useRevenueTypes } from "../../hooks/useRevenueTypes";
import { useToast } from "../../hooks/useToast";
import { formatDate, formatNumber } from "../../lib/format";

import type { FiscalRule, FiscalRuleInput, FiscalRulePreview } from "../../types/fiscal-rule";

const FIELD = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900";
const LABEL = "block text-xs font-bold text-slate-700 dark:text-slate-200";
const MIN_REASON = 5;

function currentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit" }).format(new Date());
}

export function ratePercent(rate: number): string {
  return `${(rate * 100).toLocaleString("id-ID", { maximumFractionDigits: 3 })}%`;
}

/** Percent as typed ("12,5") to a fraction; null when it is not between 0 and 100 or has over three decimals. */
export function parseRate(value: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!match) return null;
  const thousandths = Number(match[1]) * 1000 + Number((match[2] ?? "").padEnd(3, "0"));
  return thousandths <= 100_000 ? thousandths / 100_000 : null;
}

function rangeText(rule: Pick<FiscalRule, "effectiveFrom" | "effectiveTo">): string {
  const from = rule.effectiveFrom <= "1900-12" ? "Awal pencatatan" : formatPeriod(rule.effectiveFrom);
  return `${from} – ${rule.effectiveTo ? formatPeriod(rule.effectiveTo) : "seterusnya"}`;
}

type RuleState = "current" | "future" | "ended" | "voided";
const STATE_LABELS: Record<RuleState, string> = { current: "Berlaku", future: "Akan berlaku", ended: "Berakhir", voided: "Dibatalkan" };
const STATE_CLASSES: Record<RuleState, string> = {
  current: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  future: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300",
  ended: "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  voided: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
};

/** Neither will be applied to anything uploaded from now on. */
const isPast = (state: RuleState) => state === "ended" || state === "voided";

function ruleState(rule: FiscalRule, today: string): RuleState {
  if (rule.voided) return "voided";
  if (rule.effectiveFrom > today) return "future";
  return rule.effectiveTo !== null && rule.effectiveTo < today ? "ended" : "current";
}

function PreviewPanel({ input, preview, saving, onSave }: { input: FiscalRuleInput; preview: FiscalRulePreview; saving: boolean; onSave: () => void }) {
  const { estimate, supersedes, resumes, unchangedPayments } = preview;
  return (
    <section aria-labelledby="rule-preview-title" className="mt-5 space-y-4 rounded-2xl border border-cyan-200 bg-cyan-50/50 p-4 dark:border-cyan-900 dark:bg-cyan-950/20" data-testid="rule-preview">
      <h3 id="rule-preview-title" className="text-sm font-extrabold text-slate-900 dark:text-slate-100">Perkiraan dampak</h3>
      <p className="text-xs text-slate-600 dark:text-slate-300">
        Dihitung dari data {formatPeriod(estimate.from)}–{formatPeriod(estimate.to)}: bila tarif {ratePercent(input.rate)} dipakai untuk{" "}
        {formatNumber(estimate.affectedRegions)} wilayah dengan total bruto <Rupiah value={estimate.gross} />.
      </p>
      <dl className="grid gap-3 sm:grid-cols-3">
        {([["Bagian provinsi sekarang", estimate.currentShare], ["Dengan aturan ini", estimate.newShare], ["Selisih", estimate.difference]] as const).map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
            <dt className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="mt-1 text-sm font-extrabold text-slate-900 dark:text-slate-100"><Rupiah value={value} compact={false} /></dd>
          </div>
        ))}
      </dl>
      <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600 dark:text-slate-300">
        {supersedes && (
          <li>
            Versi {supersedes.version} ({ratePercent(supersedes.rate)}){" "}
            {supersedes.effectiveFrom === input.effectiveFrom ? "dibatalkan dan diganti seluruhnya" : `berakhir sebelum ${formatPeriod(input.effectiveFrom)}`}
.
          </li>
        )}
        {resumes && <li>Mulai {formatPeriod(resumes.from)} tarifnya kembali {ratePercent(resumes.rate)}.</li>}
        {input.effectiveTo && !resumes && supersedes && <li>Setelah {formatPeriod(input.effectiveTo)} berlaku aturan yang lebih umum.</li>}
        <li>
          {unchangedPayments > 0
            ? `${formatNumber(unchangedPayments)} data yang sudah tersimpan pada masa berlaku ini tetap memakai aturan lamanya. Unggah ulang datanya bila harus dihitung dengan tarif baru.`
            : "Belum ada data tersimpan pada masa berlaku ini."}
        </li>
      </ul>
      <Button type="button" onClick={onSave} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800">
        {saving ? "Menyimpan…" : "Simpan aturan"}
      </Button>
    </section>
  );
}

function RuleForm() {
  const { data: types = [] } = useRevenueTypes();
  const provinces = useRegions({ level: "province" });
  const [revenueType, setRevenueType] = useState("");
  const [provinceId, setProvinceId] = useState("");
  const [regencyId, setRegencyId] = useState("");
  const [rateText, setRateText] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [previewed, setPreviewed] = useState<FiscalRuleInput | null>(null);
  const regencies = useRegions({ level: "regency", parent: provinceId || undefined }, { enabled: Boolean(provinceId) });
  const preview = usePreviewFiscalRule();
  const save = useSaveFiscalRule();
  const { addToast } = useToast();

  /** Any change makes the shown impact outdated, so it has to be calculated again before saving. */
  const change = (apply: () => void) => {
    apply();
    setPreviewed(null);
    setProblem(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const rate = parseRate(rateText);
    if (rate === null) return setProblem("Tarif harus antara 0 dan 100 persen, paling banyak tiga angka di belakang koma.");
    if (!from) return setProblem("Isi bulan mulai berlaku.");
    if (to && to < from) return setProblem("Bulan akhir harus sesudah atau sama dengan bulan mulai.");
    if (reason.trim().length < MIN_REASON) return setProblem(`Tulis dasar atau alasan aturan, minimal ${MIN_REASON} karakter.`);
    const input: FiscalRuleInput = {
      revenueType: revenueType || null,
      regionId: regencyId || provinceId || null,
      rate,
      effectiveFrom: from,
      effectiveTo: to || null,
      reason: reason.trim()
    };
    preview.mutate(input, { onSuccess: () => setPreviewed(input), onError: (error) => setProblem(error.message) });
  };

  const saveRule = () => {
    if (!previewed) return;
    save.mutate(previewed, {
      onSuccess: () => {
        addToast("success", "Aturan tersimpan.");
        setPreviewed(null);
        setRateText("");
        setReason("");
      },
      onError: (error) => setProblem(error.message)
    });
  };

  return (
    <section aria-labelledby="rule-form-title" className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <h2 id="rule-form-title" className="text-base font-extrabold text-slate-900 dark:text-slate-100">Aturan baru</h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Aturan yang paling khusus menang: kabupaten/kota, lalu provinsi, lalu nasional. Di tempat yang sama, aturan untuk satu jenis menang atas aturan semua jenis.
      </p>
      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={LABEL}>
          Jenis penerimaan
          <select value={revenueType} onChange={(event) => change(() => setRevenueType(event.target.value))} className={FIELD}>
            <option value="">Semua jenis</option>
            {types.map((type) => <option key={type.code} value={type.code}>{type.name}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          Provinsi
          <select value={provinceId} onChange={(event) => change(() => { setProvinceId(event.target.value); setRegencyId(""); })} className={FIELD}>
            <option value="">Seluruh Indonesia</option>
            {(provinces.data ?? []).map((region) => <option key={region.id} value={region.id}>{region.name}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          Kabupaten/kota
          <select value={regencyId} disabled={!provinceId} onChange={(event) => change(() => setRegencyId(event.target.value))} className={`${FIELD} disabled:bg-slate-100 dark:disabled:bg-slate-800`}>
            <option value="">{provinceId ? "Semua di provinsi ini" : "Pilih provinsi dulu"}</option>
            {provinceId && (regencies.data ?? []).map((region) => <option key={region.id} value={region.id}>{region.name}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          Bagian provinsi (%)
          <input inputMode="decimal" value={rateText} placeholder="15" onChange={(event) => change(() => setRateText(event.target.value))} className={FIELD} />
        </label>
        <label className={LABEL}>
          Berlaku mulai
          <input type="month" value={from} onChange={(event) => change(() => setFrom(event.target.value))} className={FIELD} />
        </label>
        <label className={LABEL}>
          Berlaku sampai (opsional)
          <input type="month" value={to} onChange={(event) => change(() => setTo(event.target.value))} className={FIELD} />
        </label>
        <label className={`${LABEL} sm:col-span-2`}>
          Dasar atau alasan
          <input value={reason} maxLength={500} placeholder="Mis. Perda Nomor 3 Tahun 2026" onChange={(event) => change(() => setReason(event.target.value))} className={FIELD} />
        </label>
        <div className="sm:col-span-2 lg:col-span-4">
          {problem && <p role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">{problem}</p>}
          <Button type="submit" variant="outline" disabled={preview.isPending}>{preview.isPending ? "Menghitung…" : "Lihat dampak"}</Button>
        </div>
      </form>
      {previewed && preview.data && <PreviewPanel input={previewed} preview={preview.data} saving={save.isPending} onSave={saveRule} />}
    </section>
  );
}

function EndRuleDialog({ rule, onClose }: { rule: FiscalRule; onClose: () => void }) {
  const [effectiveTo, setEffectiveTo] = useState(currentMonth());
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const end = useEndFiscalRule();
  const { addToast } = useToast();
  const confirm = () => {
    if (!effectiveTo || effectiveTo < rule.effectiveFrom) return setProblem("Bulan terakhir tidak boleh sebelum aturan mulai berlaku.");
    if (reason.trim().length < MIN_REASON) return setProblem(`Tulis alasan, minimal ${MIN_REASON} karakter.`);
    end.mutate({ id: rule.id, effectiveTo, reason: reason.trim() }, {
      onSuccess: () => {
        addToast("success", "Aturan diakhiri.");
        onClose();
      },
      onError: (error) => setProblem(error.message)
    });
  };
  return (
    <ConfirmDialog
      open
      title="Akhiri aturan ini?"
      description={
        <div className="space-y-3">
          <p>
            {rule.regionName ?? "Seluruh Indonesia"} · {rule.revenueTypeName ?? "Semua jenis"} · {ratePercent(rule.rate)}. Sesudahnya berlaku aturan yang lebih umum.
          </p>
          <label className={LABEL}>
            Bulan terakhir berlaku
            <input type="month" value={effectiveTo} onChange={(event) => setEffectiveTo(event.target.value)} className={FIELD} />
          </label>
          <label className={LABEL}>
            Alasan
            <input value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className={FIELD} />
          </label>
          {problem && <p role="alert" className="text-xs font-bold text-rose-700 dark:text-rose-300">{problem}</p>}
        </div>
      }
      confirmLabel="Akhiri aturan"
      pending={end.isPending}
      onConfirm={confirm}
      onCancel={onClose}
    />
  );
}

export function FiscalRulesPage() {
  const query = useFiscalRules();
  const [ending, setEnding] = useState<FiscalRule | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const today = currentMonth();
  const rules = useMemo(() => query.data ?? [], [query.data]);
  const visible = showEnded ? rules : rules.filter((rule) => !isPast(ruleState(rule, today)));
  const endedCount = rules.length - rules.filter((rule) => !isPast(ruleState(rule, today))).length;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      <header className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <Percent className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Aturan bagi hasil</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Bagian provinsi dari penerimaan bruto. Data yang sudah tersimpan tetap memakai aturan saat data itu disimpan.</p>
        </div>
      </header>

      <RuleForm />

      <section aria-labelledby="rule-list-title" className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="rule-list-title" className="text-base font-extrabold text-slate-900 dark:text-slate-100">Daftar aturan</h2>
          {endedCount > 0 && (
            <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={showEnded} onChange={(event) => setShowEnded(event.target.checked)} className="h-4 w-4 rounded border-slate-300 dark:border-slate-600" />
              Tampilkan {formatNumber(endedCount)} yang sudah berakhir
            </label>
          )}
        </div>
        <div className="mt-4">
          <QueryState {...queryStateProps(query, visible.length === 0)} loadingLabel="Memuat aturan…" errorTitle="Gagal memuat aturan." emptyTitle="Belum ada aturan.">
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel aturan bagi hasil">
              <table className="stack-table w-full sm:min-w-[820px] text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  <tr>
                    {["Wilayah", "Jenis", "Bagian provinsi", "Masa berlaku", "Status", "Dasar", "Aksi"].map((heading) => (
                      <th key={heading} scope="col" className="px-4 py-3 font-extrabold">{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visible.map((rule) => {
                    const state = ruleState(rule, today);
                    const isBase = rule.regionId === null && rule.revenueType === null;
                    return (
                      <tr key={rule.id} data-testid="fiscal-rule-row" className="align-top">
                        <th scope="row" className="px-4 py-3 font-bold text-slate-900 dark:text-slate-100">{rule.regionName ?? "Seluruh Indonesia"}</th>
                        <td data-label="Jenis" className="px-4 py-3">{rule.revenueTypeName ?? "Semua jenis"}</td>
                        <td data-label="Bagian provinsi" className="px-4 py-3 text-sm font-extrabold tabular-nums">{ratePercent(rule.rate)}</td>
                        <td data-label="Masa berlaku" className="px-4 py-3">{rangeText(rule)}</td>
                        <td data-label="Status" className="px-4 py-3"><span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATE_CLASSES[state]}`}>{STATE_LABELS[state]}</span></td>
                        <td className="max-w-64 px-4 py-3">
                          {rule.reason}
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">Versi {rule.version} · {formatDate(rule.createdAt)}{rule.endReason ? ` · ${rule.endReason}` : ""}</span>
                        </td>
                        <td className="px-4 py-3">
                          {rule.effectiveTo === null && !isBase ? (
                            <Button type="button" size="sm" variant="outline" onClick={() => setEnding(rule)} aria-label={`Akhiri aturan ${rule.regionName ?? "nasional"} ${rule.revenueTypeName ?? "semua jenis"}`}>Akhiri</Button>
                          ) : isBase && rule.effectiveTo === null ? (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">Selalu ada; buat versi baru untuk mengubah</span>
                          ) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </QueryState>
        </div>
      </section>

      {ending && <EndRuleDialog rule={ending} onClose={() => setEnding(null)} />}
    </div>
  );
}
