import { Suspense, lazy, useEffect, useMemo } from "react";
import { Filter, Map as MapIcon, RefreshCcw } from "lucide-react";

import { useRegions } from "../../hooks/useRegions";
import { cn } from "../../lib/utils";
import { COMPARISON_LABELS, COMPARISON_MODES } from "../../lib/comparison";
import { InfoCard } from "../dashboard/InfoCard";
import { LegendCard, type LegendItem } from "../dashboard/LegendCard";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { PressRing } from "../ui/PressRing";
import { RevenueTypeSelect } from "../ui/RevenueTypeSelect";

import { CLASSIFICATION_LABELS } from "./ClassificationToggle";
import { MapBreadcrumb } from "./MapBreadcrumb";
import { EmptyMapAnimation } from "./EmptyMapAnimation";
import { CHIP, PANEL_CARD, PILL_BUTTON } from "./MapPanel";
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
const PILL = "ls-pill min-h-9 shrink-0 px-4 text-sm";
/** The chosen one stays pressed in, the others stand out. */
const PILL_ON = "ls-well is-pressed font-bold";
const PILL_OFF = "ls-card font-medium text-(--ink)/85 hover:text-(--ink)";
const OVERLAY = "map-veil absolute inset-0 z-30 flex flex-col items-center justify-center overflow-y-auto p-6 text-center";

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
    <div className={cn(PANEL_CARD, "space-y-5 [--r:36px]")} data-testid="map-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <span className="ls-icon shrink-0" aria-hidden="true"><MapIcon className="h-6 w-6" /></span>
          <div>
            <h2 className="font-heading text-2xl font-bold leading-tight tracking-tight">Peta Panas Realisasi Spasial</h2>
            <p className="text-sm text-(--ink)/75">
              Kelas {classificationLabel.toLowerCase()} realisasi per {level === 1 ? "provinsi" : "kabupaten/kota"}{period ? `, ${periodLabel}` : ""}.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className={CHIP} data-testid="map-classification-badge">
            Klasifikasi {classificationLabel}
          </span>
          <MapViewToggle value={view} onChange={setView} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <MapBreadcrumb
          level={level}
          parentName={parentName}
          regionName={selectedRegionName}
          onShowLevel={mapView.showLevel}
          onClearRegion={() => onSelectRegion(null)}
        />
        <div className="flex flex-wrap items-center gap-3">
          {!isPublic && (
            <label className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-(--ink)/80">
              Bandingkan dengan
              <select
                value={comparison}
                onChange={(event) => setComparison(event.target.value as ComparisonMode)}
                className="ls-well ls-pill well-select min-h-11 text-sm font-semibold text-(--ink)"
              >
                {COMPARISON_MODES.map((mode) => <option key={mode} value={mode}>{COMPARISON_LABELS[mode].long}</option>)}
              </select>
            </label>
          )}
          <RevenueTypeSelect value={revenueTypes} onChange={onRevenueTypesChange} labelHidden />
        </div>
      </div>

      <div className={ready && view === "peta" ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18.5rem]" : undefined}>
        <div
          className={cn("ls-well map-well relative w-full md:h-[28rem] lg:h-[36rem]", view === "tabel" || !ready ? "h-[28rem]" : "h-80")}
          data-testid="map-canvas"
        >
        {status === "loading" && (
          <div className={cn(OVERLAY, "gap-3")}>
            <div className="h-8 w-8 animate-spin rounded-full border-3 border-emerald-600 border-t-transparent" aria-hidden="true" />
            <span className="text-sm font-semibold">Memuat Peta Spasial...</span>
          </div>
        )}

        {status === "empty" && (
          <div className={cn(OVERLAY, "sm:justify-center")} data-testid="map-empty">
            <EmptyMapAnimation className="mb-2 h-48 w-62 shrink-0" />
            <p className="font-heading text-2xl font-bold tracking-tight">Belum Ada Data Peta</p>
            <p className="mt-1 text-sm text-(--ink)/80">
              {revenueTypes.length > 0
                ? "Belum ada wilayah yang melaporkan jenis penerimaan ini pada periode terpilih."
                : "Belum ada wilayah yang melapor pada periode ini."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              {revenueTypes.length > 0 && (
                <button
                  type="button"
                  onClick={() => onRevenueTypesChange([])}
                  className={PILL_BUTTON}
                >
                  Tampilkan semua jenis
                </button>
              )}
              <button
                type="button"
                onClick={() => document.querySelector<HTMLElement>('[aria-label="Pilih periode"]')?.focus()}
                className={PILL_BUTTON}
              >
                Pilih periode lain
              </button>
              {onUpload && (
                <PressRing>
                  <button type="button" onClick={onUpload} className="ls-btn is-compact text-sm">
                    Unggah data
                  </button>
                </PressRing>
              )}
            </div>
          </div>
        )}

        {status === "error" && (
          <div className={OVERLAY}>
            <span className="ls-icon mb-4 [--a:#ffc2b8] [--b:#ff7d86]" aria-hidden="true"><RefreshCcw className="h-6 w-6" /></span>
            <p className="text-base font-bold text-rose-800 dark:text-rose-200">Terjadi Kendala Memuat Lapisan Peta</p>
            <button type="button" onClick={onRetry} className={cn(PILL_BUTTON, "mt-4")}>
              Muat Ulang Data Peta
            </button>
          </div>
        )}

        {data && view === "tabel" && (
          <div className="absolute inset-0 overflow-hidden p-4" aria-hidden={!ready || undefined} inert={!ready || undefined}>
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
                <div role="alert" className={cn(OVERLAY, "gap-3")}>
                  <p className="text-base font-bold">Peta belum dapat dimuat</p>
                  <p className="max-w-xs text-sm text-(--ink)/80">Sambungan terputus saat mengambil peta. Angkanya tetap dapat dibaca sebagai tabel.</p>
                  <div className="flex flex-wrap justify-center gap-3">
                    <button type="button" onClick={() => setView("tabel")} className="ls-btn is-compact text-sm">Lihat tabel</button>
                    <button type="button" onClick={() => window.location.reload()} className={PILL_BUTTON}>Muat ulang halaman</button>
                  </div>
                </div>
              }
            >
              <Suspense fallback={<div className="h-full w-full animate-pulse bg-(--c3)/15" />}>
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

        {/* Beside the map, below it on a small screen; never on top of it. Night in both themes, so its texts take the dark colours. */}
        {ready && view === "peta" && (
          <div className="ls-night dark grid content-start gap-x-8 gap-y-5 p-5 [--r:26px] md:grid-cols-2 lg:min-h-[36rem] lg:grid-cols-1" data-testid="map-focus">
            <LegendCard
              items={legend}
              onHoverItem={onHoverLegend}
              active={legendHighlight}
              current={activeRegion?.classIndex}
              classification={classification}
              onClassificationChange={onClassificationChange}
              classificationDisabledReason={classificationDisabledReason}
            />
            <InfoCard region={activeRegion} restricted={isPublic} comparison={data?.metadata.comparison?.mode} />
          </div>
        )}
      </div>

      <div className="-mx-5 -mb-3 flex items-center gap-2.5 overflow-x-auto px-5 pb-5 pt-1 scrollbar-none sm:-mx-6 sm:px-6">
        <span className="mr-1 flex shrink-0 items-center gap-1.5 text-sm font-medium text-(--ink)/80">
          <Filter className="h-4 w-4" aria-hidden="true" />
          <span>Filter Wilayah:</span>
        </span>
        <button type="button" aria-pressed={selectedRegionName === null} onClick={() => onSelectRegion(null)} className={cn(PILL, selectedRegionName === null ? PILL_ON : PILL_OFF)}>
          Semua Wilayah
        </button>
        {quickRegionNames.map((name) => (
          <button key={name} type="button" aria-pressed={selectedRegionName === name} onClick={() => choose(name)} className={cn(PILL, selectedRegionName === name ? PILL_ON : PILL_OFF)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
