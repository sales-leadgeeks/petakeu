import { useMemo, useState } from "react";
import { Filter, MapPin, RefreshCcw } from "lucide-react";

import { useRegions } from "../../hooks/useRegions";
import { InfoCard } from "../dashboard/InfoCard";
import { LegendCard, type LegendItem } from "../dashboard/LegendCard";
import { RevenueTypeSelect } from "../ui/RevenueTypeSelect";

import { CLASSIFICATION_LABELS } from "./ClassificationToggle";
import { MapCanvas } from "./MapCanvas";
import { PANEL_CARD } from "./MapPanel";
import { MapViewToggle, type MapView } from "./MapViewToggle";
import { RegionTable } from "./RegionTable";

import type { MapStatus, RegionStat } from "./region-stat";
import type { ClassificationMethod } from "../../lib/classify";
import type { ChoroplethResponse } from "../../types/geo";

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
  onRetry: () => void;
  /** Absent when the user may not upload. */
  onUpload?: () => void;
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
  onRetry,
  onUpload
}: MapCardProps) {
  const [view, setView] = useState<MapView>("peta");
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

  const contentKey = `${period ?? ""}:${revenueTypes.join(",")}:${isPublic}`;

  return (
    <div className={`${PANEL_CARD} space-y-4 order-first lg:order-none`} data-testid="map-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 font-['Outfit'] dark:text-slate-100">Peta Panas Realisasi Spasial</h2>
          <p className="text-xs text-slate-500 font-medium dark:text-slate-400">
            Kelas {classificationLabel.toLowerCase()} realisasi per kabupaten/kota, {periodLabel}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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

      <div
        className="relative h-[52vh] min-h-[320px] md:h-[60vh] lg:h-[calc(100vh-300px)] lg:min-h-[520px] w-full rounded-2xl overflow-hidden border border-slate-200/80 bg-slate-50 dark:border-slate-700 dark:bg-slate-950"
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
              onSelectRegion={onSelectRegion}
              onRegionFocus={(name) => onRegionHover(name ? regions.get(name) ?? null : null)}
              provinceNames={provinceNames}
            />
          </div>
        )}

        {data && view === "peta" && (
          <div className="h-full w-full" data-testid="map-surface" aria-hidden={!ready || undefined} inert={!ready || undefined}>
            <MapCanvas
              data={data}
              layerKey={`${contentKey}:${classification}`}
              fitKey={contentKey}
              isPublic={isPublic}
              legend={legend}
              legendHighlight={legendHighlight}
              selectedRegionName={selectedRegionName}
              onRegionHover={onRegionHover}
              onSelectRegion={onSelectRegion}
            />
          </div>
        )}

        {/* Only over a loaded map: never under the loading/empty/error overlays. */}
        {ready && view === "peta" && (
          <>
            <div className="absolute top-3 right-3 z-20 pointer-events-auto max-w-[240px]">
              <InfoCard region={activeRegion} restricted={isPublic} />
            </div>
            <div className="absolute bottom-3 right-3 z-20 pointer-events-auto max-w-[240px]">
              <LegendCard
                items={legend}
                onHoverItem={onHoverLegend}
                activeLabel={legendHighlight?.label ?? null}
                classification={classification}
                onClassificationChange={onClassificationChange}
                classificationDisabledReason={classificationDisabledReason}
              />
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pt-1 pb-1 scrollbar-none">
        <span className="text-xs font-bold text-slate-500 shrink-0 flex items-center gap-1 dark:text-slate-400">
          <Filter className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
          <span>Filter Wilayah:</span>
        </span>
        <button type="button" onClick={() => onSelectRegion(null)} className={`${PILL} ${selectedRegionName === null ? PILL_ON : PILL_OFF}`}>
          Semua Wilayah
        </button>
        {quickRegionNames.map((name) => (
          <button key={name} type="button" onClick={() => onSelectRegion(name)} className={`${PILL} ${selectedRegionName === name ? PILL_ON : PILL_OFF}`}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
