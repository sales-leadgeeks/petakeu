import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { UNREPORTED_COLOR, missingLabel, type MapStatus } from "../components/map/region-stat";
import { ApiHttpError } from "../api/client";
import { useIsDarkClass } from "../components/map/useIsDarkClass";
import { useBoundaries, useChoropleth } from "../hooks/useChoropleth";
import { useMapView } from "../hooks/useMapView";
import { useRevenueTypeFilter } from "../hooks/useRevenueTypes";
import { buildLegendRanges, classIndexFor, jenksBreaks, type ClassificationMethod } from "../lib/classify";
import { formatCurrencyCompact } from "../lib/format";
import { MAP_PALETTE, ZERO_CLASS, classColor } from "../lib/map-palette";

import { MapPage } from "./MapPage";

import type { LegendItem } from "../components/dashboard/LegendCard";
import type { ToastKind } from "../components/dashboard/ToastContainer";
import type { ChoroplethResponse, LegendRange } from "../types/geo";

export const CLASSIFICATION_STORAGE_KEY = "petakeu-map-classification";

const JENKS_UNAVAILABLE_REASON = "Klasifikasi Jenks memerlukan nilai realisasi dan tidak tersedia untuk akses publik.";

function readStoredClassification(): ClassificationMethod {
  try {
    return window.localStorage.getItem(CLASSIFICATION_STORAGE_KEY) === "jenks" ? "jenks" : "quantile";
  } catch {
    return "quantile";
  }
}

function storeClassification(method: ClassificationMethod) {
  try {
    window.localStorage.setItem(CLASSIFICATION_STORAGE_KEY, method);
  } catch {
    // Storage unavailable (private mode, blocked site data): keep the in-memory choice.
  }
}

/**
 * Jenks reclassification of the displayed collection only (so a drill-down
 * level is reclassified on its own values). Returns null when there are no
 * numeric values to classify (public role), in which case the server's
 * quantile classes stay.
 */
function reclassifyJenks(collection: ChoroplethResponse): { collection: ChoroplethResponse; ranges: LegendRange[] } | null {
  const values = collection.features
    .map((feature) => feature.properties.value)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  if (values.length === 0) return null;
  const breaks = jenksBreaks(values, MAP_PALETTE.length);
  const legend = buildLegendRanges(breaks, "jenks", Math.min(...values));
  return {
    collection: {
      ...collection,
      features: collection.features.map((feature) => {
        const value = feature.properties.value;
        if (typeof value !== "number" || !Number.isFinite(value) || value === 0) return feature;
        const classIndex = classIndexFor(value, breaks);
        return {
          ...feature,
          properties: { ...feature.properties, classIndex, classLabel: legend.labels[classIndex] ?? feature.properties.classLabel }
        };
      })
    },
    ranges: legend.ranges.map(({ min, max, label }) => ({ min, max, label }))
  };
}

interface MapRouteProps {
  period: string | undefined;
  isPublic: boolean;
  periodsStatus: "pending" | "error" | "success";
  selectedRegionName: string | null;
  onRetry: () => void;
  onToast?: (kind: ToastKind, message: string) => void;
}

/**
 * Owns the `/map` data: the choropleth query for the header's period, the
 * derived map status/legend, and the hover/selection state. Mounted only on
 * `/map`, so other routes do not fetch map geometry.
 */
export function MapRoute({ period, isPublic, periodsStatus, selectedRegionName, onRetry, onToast }: MapRouteProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [legendHighlight, setLegendHighlight] = useState<LegendItem | null>(null);
  const [revenueTypes, setRevenueTypes] = useRevenueTypeFilter();
  const [classification, setClassificationState] = useState<ClassificationMethod>(readStoredClassification);
  const mapView = useMapView();
  const { level, parent, comparison, showLevel } = mapView;
  const isDark = useIsDarkClass();
  const choropleth = useChoropleth(period, { publicMode: isPublic, revenueTypes, level, parent, comparison: isPublic ? undefined : comparison });
  // For the map below; asked for here so that they load beside the figures, not after them.
  useBoundaries({ level, parent });
  const data = choropleth.data;

  // Order matters: a disabled TanStack v5 query stays `isPending`, so "no
  // periods" is resolved before any pending check, and pending uses
  // `isLoading` (pending && fetching). A failed background refetch keeps the
  // last good map instead of replacing it with the error state.
  const status: MapStatus = (() => {
    if (periodsStatus === "error" || (choropleth.isError && !data)) return "error";
    if (periodsStatus === "success" && !period) return "empty";
    if (periodsStatus === "pending" || choropleth.isLoading || choropleth.isPlaceholderData) return "loading";
    if (!data) return "loading";
    if (data.metadata.totals.reportedRegencies === 0) return "empty";
    return "success";
  })();

  // Honour a server-forced redaction even if the client-side role lookup disagrees.
  const effectivePublic = isPublic || data?.metadata?.public === true;
  const serverCollection = status === "success" && data ? data : null;
  // A failed background refetch keeps the last good map; MapPage flags it.
  const staleError = status === "success" && choropleth.isError;

  // Recomputed only when the displayed collection or the method changes; no network.
  const jenks = useMemo(
    () => (serverCollection && classification === "jenks" && !effectivePublic ? reclassifyJenks(serverCollection) : null),
    [serverCollection, classification, effectivePublic]
  );
  const featureCollection = jenks?.collection ?? serverCollection;
  const appliedClassification: ClassificationMethod = jenks ? "jenks" : "quantile";

  const legendItems = useMemo<LegendItem[]>(() => {
    if (!featureCollection) return [];
    const ranges = jenks?.ranges ?? featureCollection.metadata.legend.ranges;
    const items: LegendItem[] = ranges.map((range, index) => {
      const hasBounds = range.min !== undefined && range.max !== undefined;
      return {
        classIndex: index,
        color: classColor(index, isDark),
        range: hasBounds ? [range.min as number, range.max as number] : undefined,
        label:
          !effectivePublic && hasBounds
            ? `${formatCurrencyCompact(range.min as number)} – ${formatCurrencyCompact(range.max as number)}`
            : range.label
      };
    });
    if (featureCollection.features.some((feature) => feature.properties.classIndex === ZERO_CLASS)) {
      items.unshift({ classIndex: ZERO_CLASS, color: classColor(ZERO_CLASS, isDark), label: "Rp 0" });
    }
    if (featureCollection.features.some((feature) => !feature.properties.reported)) {
      items.push({ classIndex: null, color: UNREPORTED_COLOR, label: missingLabel(effectivePublic) });
    }
    return items;
  }, [featureCollection, jenks, effectivePublic, isDark]);

  // An old link to a province that does not exist, or that this person may not open.
  const parentRefused = Boolean(parent) && choropleth.error instanceof ApiHttpError && [400, 403, 404].includes(choropleth.error.status);
  useEffect(() => {
    if (!parentRefused) return;
    showLevel(2);
    onToast?.("info", "Provinsi pada tautan ini tidak dapat dibuka.");
  }, [parentRefused, showLevel, onToast]);

  useEffect(() => {
    setLegendHighlight(null);
  }, [period, revenueTypes, effectivePublic, appliedClassification, level, parent]);

  const handleClassificationChange = useCallback((method: ClassificationMethod) => {
    setClassificationState(method);
    storeClassification(method);
  }, []);

  // Drop a ?region= that does not exist in this period's features.
  useEffect(() => {
    if (!featureCollection || !selectedRegionName || choropleth.isPlaceholderData) return;
    if (featureCollection.features.some((feature) => feature.properties.name === selectedRegionName)) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("region");
    setSearchParams(nextParams, { replace: true });
  }, [featureCollection, searchParams, selectedRegionName, setSearchParams, choropleth.isPlaceholderData]);

  useEffect(() => {
    if (!onToast) return;
    if (status === "error") onToast("error", "Gagal memuat data peta.");
    if (status === "empty" && periodsStatus === "success") onToast("info", "Belum ada data untuk periode ini.");
    // Toast once per transition into a terminal state for a period.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, period]);

  const handleRetry = useCallback(() => {
    void choropleth.refetch();
    onRetry();
  }, [choropleth, onRetry]);

  return (
    <MapPage
      period={period}
      isPublic={effectivePublic}
      status={status}
      featureCollection={featureCollection}
      dataUpdatedAt={choropleth.dataUpdatedAt}
      staleError={staleError}
      classification={appliedClassification}
      onClassificationChange={handleClassificationChange}
      classificationDisabledReason={effectivePublic ? JENKS_UNAVAILABLE_REASON : null}
      legend={legendItems}
      legendHighlight={legendHighlight}
      revenueTypes={revenueTypes}
      onRevenueTypesChange={setRevenueTypes}
      selectedRegionName={selectedRegionName}
      onHoverLegend={setLegendHighlight}
      onRetry={handleRetry}
      mapView={mapView}
    />
  );
}
