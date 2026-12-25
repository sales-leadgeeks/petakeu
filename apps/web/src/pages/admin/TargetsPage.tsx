import { useEffect, useMemo, useState } from "react";
import { Target } from "lucide-react";

import { ApiHttpError } from "../../api/client";
import { formatPeriod } from "../../components/analytics/analytics-utils";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { QueryState } from "../../components/ui/QueryState";
import { Rupiah } from "../../components/ui/Rupiah";
import { usePeriodLocks } from "../../hooks/useApprovals";
import { usePeriods } from "../../hooks/usePeriods";
import { useRegions } from "../../hooks/useRegions";
import { useRevenueTypes } from "../../hooks/useRevenueTypes";
import { useRegisterTarget, useTargets } from "../../hooks/useTargets";
import { useToast } from "../../hooks/useToast";
import { useUrlFilters, type UrlFilterSpec } from "../../lib/url-filters";
import { DEFAULT_REVENUE_TYPE } from "../../types/revenue";

import type { Region } from "../../types/region";

/** Shown both before saving (known lock) and when the server answers 409. */
export const LOCKED_TARGET_MESSAGE = "Periode terkunci; target tidak dapat diubah";

const REGION_PAGE_SIZE = 1000;

// Key tp avoids clashing with the global period param owned by App.tsx.
type TargetFilters = { tp: string; prov: string; tj: string };

const TARGET_FILTER_SPEC: UrlFilterSpec<TargetFilters> = {
  tp: { default: "", parse: (raw) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null) },
  prov: { default: "" },
  // A target belongs to one revenue type, so unlike the app-wide `jenis` filter this always names one.
  tj: { default: DEFAULT_REVENUE_TYPE }
};

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function saveErrorText(error: unknown): string {
  if (error instanceof ApiHttpError && error.status === 409) return LOCKED_TARGET_MESSAGE;
  if (error instanceof ApiHttpError && error.status === 403) return "Anda tidak berwenang mengubah target.";
  return error instanceof Error && error.message ? error.message : "Target tidak dapat disimpan.";
}

function parseTargetInput(value: string): number | null {
  const normalized = value.trim();
  if (normalized === "") return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function TargetRow({
  region,
  period,
  revenueType,
  currentTarget,
  locked
}: {
  region: Region;
  period: string;
  revenueType: string;
  currentTarget: number | undefined;
  locked: boolean;
}) {
  const [draft, setDraft] = useState(currentTarget === undefined ? "" : String(currentTarget));
  const [inputError, setInputError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const registerTarget = useRegisterTarget();
  const { addToast } = useToast();

  // Sync the draft when the stored target changes (e.g. after a save refetch).
  // Rows are keyed by region, period and type, so changing either remounts the row.
  useEffect(() => {
    setDraft(currentTarget === undefined ? "" : String(currentTarget));
  }, [currentTarget]);

  const parsed = parseTargetInput(draft);
  const unchanged = parsed !== null && parsed === currentTarget;
  const inputId = `target-${region.id}`;

  const requestSave = () => {
    if (parsed === null) {
      setInputError("Masukkan angka target yang valid (≥ 0).");
      return;
    }
    setInputError(null);
    setConfirming(true);
  };

  const confirmSave = () => {
    if (parsed === null) return;
    registerTarget.mutate(
      { regionId: region.id, period, revenueType, target: parsed },
      {
        onSuccess: () => {
          addToast("success", `Target ${region.name} tersimpan.`);
          setConfirming(false);
        },
        onError: (error) => {
          addToast("error", saveErrorText(error));
          setConfirming(false);
        }
      }
    );
  };

  return (
    <tr data-testid="target-row" data-region-id={region.id}>
      <th scope="row" className="px-4 py-3 font-bold text-slate-900 dark:text-slate-100">
        {region.name}
      </th>
      <td data-label="Target saat ini" className="px-4 py-3 text-right tabular-nums" data-testid="target-current">
        <Rupiah value={currentTarget} compact={false} />
      </td>
      <td className="px-4 py-3">
        <label htmlFor={inputId} className="sr-only">
          Target baru {region.name}
        </label>
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={draft}
          disabled={locked}
          onChange={(event) => {
            setDraft(event.target.value);
            setInputError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") requestSave();
          }}
          className="w-full min-w-[160px] rounded-xl border border-slate-200 px-3 py-1.5 text-sm tabular-nums outline-none focus:border-emerald-500 disabled:bg-slate-50 dark:border-slate-700 dark:disabled:bg-slate-800/60"
          placeholder="Rupiah"
        />
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            onClick={requestSave}
            disabled={locked || registerTarget.isPending || draft.trim() === "" || unchanged}
            aria-label={`Simpan target ${region.name}`}
            className="rounded-full bg-emerald-700 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            {registerTarget.isPending ? "Menyimpan…" : "Simpan"}
          </button>
          {inputError && (
            <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300" role="alert">
              {inputError}
            </span>
          )}
        </div>
        <ConfirmDialog
          open={confirming}
          title="Simpan target?"
          description={
            <>
              <p className="font-bold">{region.name}</p>
              <p className="mt-1">
                <Rupiah value={currentTarget} compact={false} /> → <Rupiah value={parsed} compact={false} />
              </p>
            </>
          }
          confirmLabel="Simpan target"
          destructive={false}
          pending={registerTarget.isPending}
          onConfirm={confirmSave}
          onCancel={() => setConfirming(false)}
        />
      </td>
    </tr>
  );
}

export function TargetsPage() {
  const periodsQuery = usePeriods();
  const [{ tp, prov, tj: revenueType }, setFilters] = useUrlFilters(TARGET_FILTER_SPEC);

  // Default (not written to the URL) to the newest month with data, else the current month.
  let defaultPeriod = "";
  if (periodsQuery.data?.length) defaultPeriod = periodsQuery.data[0];
  else if (periodsQuery.isError || (periodsQuery.isSuccess && !periodsQuery.data?.length)) defaultPeriod = currentMonth();
  const period = tp || defaultPeriod;

  const { data: revenueTypes = [] } = useRevenueTypes();
  const provincesQuery = useRegions({ level: "province", pageSize: REGION_PAGE_SIZE });
  const provinces = useMemo(
    () => [...(provincesQuery.data ?? [])].sort((left, right) => left.name.localeCompare(right.name, "id")),
    [provincesQuery.data]
  );

  const provinceId = prov || provinces[0]?.id || "";

  const regenciesQuery = useRegions(
    { level: "regency", parent: provinceId || undefined, pageSize: REGION_PAGE_SIZE },
    { enabled: Boolean(provinceId) }
  );
  const regencies = useMemo(
    () =>
      [...(regenciesQuery.data ?? [])]
        // Defensive: also filter client-side in case a deployment ignores `parent`.
        .filter((region) => !provinceId || region.parentId === undefined || region.parentId === provinceId)
        .sort((left, right) => left.name.localeCompare(right.name, "id")),
    [regenciesQuery.data, provinceId]
  );

  const targetsQuery = useTargets(
    { period: period || undefined, provinceIds: provinceId ? [provinceId] : undefined, revenueTypes: [revenueType] },
    { enabled: Boolean(period && provinceId) }
  );
  const targetByRegion = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of targetsQuery.data ?? []) {
      if (item.period === period && item.revenueType === revenueType) map.set(item.regionId, item.target);
    }
    return map;
  }, [targetsQuery.data, period, revenueType]);

  const locksQuery = usePeriodLocks();
  const locked = Boolean(period && locksQuery.data?.some((lock) => lock.period.slice(0, 7) === period));

  const loading = provincesQuery.isLoading || (Boolean(provinceId) && (regenciesQuery.isLoading || targetsQuery.isLoading));
  const failed = provincesQuery.isError || regenciesQuery.isError || targetsQuery.isError;

  return (
    <div className="mx-auto max-w-5xl pb-12">
      <section className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900" aria-labelledby="targets-title">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Target className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 id="targets-title" className="text-xl font-bold text-slate-900 dark:text-slate-100">Target pendapatan</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Isi target bruto per kabupaten/kota, bulan, dan jenis. Target dibandingkan dengan realisasi jenis yang sama.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
            Periode
            <input
              type="month"
              value={period}
              onChange={(event) => setFilters({ tp: event.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700"
            />
          </label>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
            Provinsi
            <select
              value={provinceId}
              onChange={(event) => setFilters({ prov: event.target.value })}
              disabled={!provinces.length}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900"
            >
              {!provinces.length && <option value="">Pilih provinsi</option>}
              {provinces.map((province) => (
                <option key={province.id} value={province.id}>
                  {province.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
            Jenis penerimaan
            <select
              value={revenueType}
              onChange={(event) => setFilters({ tj: event.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900"
            >
              {revenueTypes.map((type) => (
                <option key={type.code} value={type.code}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {locked && (
          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="status" data-testid="targets-locked">
            {LOCKED_TARGET_MESSAGE} (periode {formatPeriod(period)} dikunci oleh admin).
          </p>
        )}

        <div className="mt-4">
          <QueryState
            isLoading={loading || !period}
            isError={failed}
            isEmpty={regencies.length === 0}
            onRetry={() => {
              void provincesQuery.refetch();
              void regenciesQuery.refetch();
              void targetsQuery.refetch();
            }}
            loadingLabel="Memuat daftar wilayah dan target…"
            errorTitle="Gagal memuat data target."
            emptyTitle="Tidak ada kabupaten/kota untuk provinsi ini."
          >
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel target pendapatan">
              <table className="stack-table w-full sm:min-w-[640px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-100/80 font-bold uppercase text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-3">Kabupaten/Kota</th>
                    <th scope="col" className="px-4 py-3 text-right">Target saat ini</th>
                    <th scope="col" className="px-4 py-3">Target baru (Rp)</th>
                    <th scope="col" className="px-4 py-3">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 text-slate-700 dark:divide-slate-700 dark:text-slate-200">
                  {regencies.map((region) => (
                    <TargetRow
                      key={`${region.id}-${period}-${revenueType}`}
                      region={region}
                      period={period}
                      revenueType={revenueType}
                      currentTarget={targetByRegion.get(region.id)}
                      locked={locked}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </QueryState>
        </div>
        <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">Target juga dapat diisi lewat kolom “target” pada berkas unggahan.</p>
      </section>
    </div>
  );
}
