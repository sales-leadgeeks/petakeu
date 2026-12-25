import { Suspense, lazy, useEffect, useMemo } from "react";
import { Filter, MapPin, RefreshCcw } from "lucide-react";

import { useRegions } from "../../hooks/useRegions";
import { COMPARISON_LABELS, COMPARISON_MODES } from "../../lib/comparison";
import { InfoCard } from "../dashboard/InfoCard";
import { LegendCard, type LegendItem } from "../dashboard/LegendCard";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { primaryButtonClass, secondaryButtonClass } from "../ui/form";
import { RevenueTypeSelect } from "../ui/RevenueTypeSelect";

import { CLASSIFICATION_LABELS } from "./ClassificationToggle";
import { MapBreadcrumb } from "./MapBreadcrumb";
import { PANEL_CARD } from "./MapPanel";
import { MapViewToggle } from "./MapViewToggle";
import { RegionTable } from "./RegionTable";

import type { MapStatus, RegionStat } from "./region-stat";
import type { MapViewState } from "../../hooks/useMapView";
import type { ClassificationMethod } from "../../lib/classify";
import type { ComparisonMode } from "../../types/comparison";
import type { ChoroplethResponse } from "../../types/geo";

// Leaflet is a fifth of the app's code. The rest shows before it arrives.
const loadCanvas = () => import("./MapCanvas").then((module) => ({ default: module.MapCanvas }));
const MapCanvas = lazy(loadCanvas);

const QUICK_PILL_COUNT = 8;
const PILL = "rounded-full px-3 py-1 text-xs font-bold transition shrink-0";
const PILL_ON = "bg-brand-primary text-white";
const PILL_OFF = "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700";
const OVERLAY = "absolute inset-0 z-30 flex flex-col items-center justify-center p-6 text-center";

interface MapCardProps {
  status: MapStatus;
  data: ChoroplethResponse | null;
  regions: Map<string, RegionStat>;
  isPublic: boolean;
  period: string | undefined;
  periodLabel: string;
  legend: LegendItem[];
  legendHighlight: LegendItem | null;
  onHoverLegend: (item: LegendItem | null) => void;
  classification: ClassificationMethod;
  onClassificationChange?: (method: ClassificationMethod) => void;
  classificationDisabledReason?: string | null;
  revenueTypes: string[];
  onRevenueTypesChange: (types: string[]) => void;
  /** The region described by the info card: hovered, else selected, else the largest. */
  activeRegion: RegionStat | null;
  selectedRegionName: string | null;
  onRegionHover: (region: RegionStat | null) => void;
  onSelectRegion: (name: string | null) => void;
  mapView: MapViewState;
  /** The province that is open. */
  parentName: string | null;
  onRetry: () => void;
  /** Absent when the user may not upload. */
  onUpload?: () => void;
}

const versions = new WeakMap<object, number>();
let lastVersion = 0;
/** The shapes keep what they were made with, so new figures, or another comparison, need new shapes. */
function versionOf(data: object): number {
  if (!versions.has(data)) versions.set(data, (lastVersion += 1));
  return versions.get(data)!;
}

export function MapCard({
  status,
  data,
  regions,
  isPublic,
  period,
  periodLabel,
  legend,
  legendHighlight,
  onHoverLegend,
  classification,
  onClassificationChange,
  classificationDisabledReason = null,
  revenueTypes,
  onRevenueTypesChange,
  activeRegion,
  selectedRegionName,
  onRegionHover,
  onSelectRegion,
  mapView,
  parentName,
  onRetry,
  onUpload
}: MapCardProps) {
  const { view, setView, level, comparison, setComparison } = mapView;
  // Together with the data, not after it.
  useEffect(() => {
    if (view === "peta") loadCanvas().catch(() => undefined);
  }, [view]);
  const provinceLevel = data?.metadata.level === 1;
  /** A province opens; a kabupaten/kota is selected. */
  const choose = (name: string) => (provinceLevel ? mapView.openProvince(regions.get(name)!.regionId) : onSelectRegion(name));
  const ready = status === "success";
  const classificationLabel = CLASSIFICATION_LABELS[classification];

  // Province column of the table; same query keys as the command palette.
  const provinces = useRegions({ level: "province" });
  const regencies = useRegions({ level: "regency" }, { enabled: view === "tabel" && Boolean(data) });
  const provinceNames = useMemo(() => {
    if (!regencies.data || !provinces.data) return undefined;
    const provinceById = new Map(provinces.data.map((province) => [province.id, province.name] as const));
    return Object.fromEntries(regencies.data.map((regency) => [regency.id, provinceById.get(regency.parentId ?? "") ?? ""]));
  }, [regencies.data, provinces.data]);

  // The largest regions; the public has no values to rank by.
  const quickRegionNames = useMemo(() => {
    const names = [...regions.values()]
      .filter((region) => region.value !== null)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
      .slice(0, QUICK_PILL_COUNT)
      .map((region) => region.name);
    if (selectedRegionName && !names.includes(selectedRegionName)) names.push(selectedRegionName);
    return names;
  }, [regions, selectedRegionName]);

  const contentKey = `${period ?? ""}:${revenueTypes.join(",")}:${isPublic}:${level}:${mapView.parent ?? ""}`;

  return (
    <div className={`${PANEL_CARD} order-first space-y-4 lg:order-none`} data-testid="map-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 font-heading dark:text-slate-100">Peta Panas Realisasi Spasial</h2>
          <p className="text-xs text-slate-500 font-medium dark:text-slate-400">
            Kelas {classificationLabel.toLowerCase()} realisasi per {level === 1 ? "provinsi" : "kabupaten/kota"}{period ? `, ${periodLabel}` : ""}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isPublic && (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              Bandingkan dengan
              <select
                value={comparison}
                onChange={(event) => setComparison(event.target.value as ComparisonMode)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900"
              >
                {COMPARISON_MODES.map((mode) => <option key={mode} value={mode}>{COMPARISON_LABELS[mode].long}</option>)}
              </select>
            </label>
          )}
          <RevenueTypeSelect value={revenueTypes} onChange={onRevenueTypesChange} labelHidden />
          <span
            className="text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
            data-testid="map-classification-badge"
          >
            Klasifikasi {classificationLabel}
          </span>
          <MapViewToggle value={view} onChange={setView} />
        </div>
      </div>

      <MapBreadcrumb
        level={level}
        parentName={parentName}
        regionName={selectedRegionName}
        onShowLevel={mapView.showLevel}
        onClearRegion={() => onSelectRegion(null)}
      />

      <div className={ready && view === "peta" ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]" : undefined}>
        <div
          className={`relative w-full overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50 ${view === "tabel" || !ready ? "h-[28rem]" : "h-72"} md:h-[28rem] lg:h-[32rem] dark:border-slate-700 dark:bg-slate-950`}
          data-testid="map-canvas"
        >
        {status === "loading" && (
          <div className={`${OVERLAY} gap-2 bg-white/80 backdrop-blur-xs dark:bg-slate-950/80`}>
            <div className="h-8 w-8 animate-spin rounded-full border-3 border-emerald-600 border-t-transparent" aria-hidden="true" />
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Memuat Peta Spasial...</span>
          </div>
        )}

        {status === "empty" && (
          <div className={`${OVERLAY} bg-white/90 dark:bg-slate-950/90`} data-testid="map-empty">
            <MapPin className="h-8 w-8 text-amber-500 mb-2" aria-hidden="true" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Belum Ada Data Peta</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {revenueTypes.length > 0
                ? "Belum ada wilayah yang melaporkan jenis penerimaan ini pada periode terpilih."
                : "Belum ada wilayah yang melapor pada periode ini."}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {revenueTypes.length > 0 && (
                <button
                  type="button"
                  onClick={() => onRevenueTypesChange([])}
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  Tampilkan semua jenis
                </button>
              )}
              <button
                type="button"
                onClick={() => document.querySelector<HTMLElement>('[aria-label="Pilih periode"]')?.focus()}
                className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                Pilih periode lain
              </button>
              {onUpload && (
                <button
                  type="button"
                  onClick={onUpload}
                  className="min-h-11 rounded-xl bg-brand-primary px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-brand-primary-active"
                >
                  Unggah data
                </button>
              )}
            </div>
          </div>
        )}

        {status === "error" && (
          <div className={`${OVERLAY} bg-white/90 dark:bg-slate-950/90`}>
            <RefreshCcw className="h-8 w-8 text-rose-500 mb-2" aria-hidden="true" />
            <p className="text-sm font-bold text-rose-600 dark:text-rose-400">Terjadi Kendala Memuat Lapisan Peta</p>
            <button type="button" onClick={onRetry} className="mt-2 rounded-xl bg-rose-600 px-4 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-rose-500">
              Muat Ulang Data Peta
            </button>
          </div>
        )}

        {data && view === "tabel" && (
          <div className="absolute inset-0 overflow-hidden bg-white p-3 dark:bg-slate-900" aria-hidden={!ready || undefined} inert={!ready || undefined}>
            <RegionTable
              features={data.features}
              legend={legend}
              selectedRegionName={selectedRegionName}
              isPublic={isPublic}
              onSelectRegion={choose}
              onRegionFocus={(name) => onRegionHover(name ? regions.get(name) ?? null : null)}
              provinceNames={provinceNames}
              provinceLevel={provinceLevel}
              hideProvince={Boolean(parentName)}
              comparison={data.metadata.comparison}
            />
          </div>
        )}

        {data && view === "peta" && (
          <div className="h-full w-full" data-testid="map-surface" aria-hidden={!ready || undefined} inert={!ready || undefined}>
            <ErrorBoundary
              fallback={
                <div role="alert" className={`${OVERLAY} gap-3 bg-white dark:bg-slate-900`}>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Peta belum dapat dimuat</p>
                  <p className="max-w-xs text-xs text-slate-600 dark:text-slate-300">Sambungan terputus saat mengambil peta. Angkanya tetap dapat dibaca sebagai tabel.</p>
                  <div className="flex flex-wrap justify-center gap-3">
                    <button type="button" onClick={() => setView("tabel")} className={primaryButtonClass}>Lihat tabel</button>
                    <button type="button" onClick={() => window.location.reload()} className={secondaryButtonClass}>Muat ulang halaman</button>
                  </div>
                </div>
              }
            >
              <Suspense fallback={<div className="h-full w-full animate-pulse bg-slate-100 dark:bg-slate-800" />}>
                <MapCanvas
                  data={data}
                  layerKey={`${contentKey}:${classification}:${versionOf(data)}`}
                  fitKey={contentKey}
                  isPublic={isPublic}
                  legend={legend}
                  legendHighlight={legendHighlight}
                  selectedRegionName={selectedRegionName}
                  onRegionHover={onRegionHover}
                  onSelectRegion={choose}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
        </div>

        {/* Beside the map, below it on a small screen; never on top of it. */}
        {ready && view === "peta" && (
          <div className="grid content-start gap-4 md:grid-cols-2 lg:grid-cols-1">
            <LegendCard
              items={legend}
              onHoverItem={onHoverLegend}
              active={legendHighlight}
              classification={classification}
              onClassificationChange={onClassificationChange}
              classificationDisabledReason={classificationDisabledReason}
            />
            <InfoCard region={activeRegion} restricted={isPublic} comparison={data?.metadata.comparison?.mode} />
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pt-1 pb-1 scrollbar-none">
        <span className="text-xs font-bold text-slate-500 shrink-0 flex items-center gap-1 dark:text-slate-400">
          <Filter className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span>Filter Wilayah:</span>
        </span>
        <button type="button" onClick={() => onSelectRegion(null)} className={`${PILL} ${selectedRegionName === null ? PILL_ON : PILL_OFF}`}>
          Semua Wilayah
        </button>
        {quickRegionNames.map((name) => (
          <button key={name} type="button" onClick={() => choose(name)} className={`${PILL} ${selectedRegionName === name ? PILL_ON : PILL_OFF}`}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
