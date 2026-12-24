import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import L, { type LeafletMouseEvent } from "leaflet";
import {
  MapPin,
  RefreshCcw,
  Filter,
  ArrowUpRight,
  UploadCloud,
  FileText,
  AlertTriangle,
  Trophy,
  Activity,
  TrendingUp
} from "lucide-react";
import { GeoJSON, MapContainer, TileLayer, useMap } from "react-leaflet";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { AlertBanner } from "../components/dashboard/AlertBanner";
import { InfoCard } from "../components/dashboard/InfoCard";
import { LegendCard, type LegendItem } from "../components/dashboard/LegendCard";
import { SavedViewsMenu } from "../components/dashboard/SavedViewsMenu";
import { CLASSIFICATION_LABELS } from "../components/map/ClassificationToggle";
import { MapViewToggle, type MapView } from "../components/map/MapViewToggle";
import { RegionTable } from "../components/map/RegionTable";
import { useIsDarkClass } from "../components/map/useIsDarkClass";
import { formatAmountFull, formatPercent, formatPeriod, formatUpdatedAt } from "../components/analytics/analytics-utils";
import { YtdTargetGauge } from "../components/analytics/YtdTargetGauge";
import { SortableHeader } from "../components/ui/SortableHeader";
import { sortRows, useSortState } from "../lib/table";
import { useAnalytics } from "../hooks/useAnalytics";
import { useLeague, useWatchlist } from "../hooks/useMapPanels";
import { useRegions } from "../hooks/useRegions";
import { hasMinimumRouteRole } from "../config/routes";
import { useAdminAccess } from "../lib/auth";
import { formatCurrency, formatCurrencyCompact } from "../lib/format";
import { LEAGUE_TIER_LABELS, RISK_CATEGORY_LABELS } from "../lib/labels";
import { BOUNDARY_ATTRIBUTION_HTML, getTileConfig } from "../lib/map-tiles";

import type { Feature, GeoJsonObject } from "geojson";
import type { ChoroplethFeatureProperties, ChoroplethResponse } from "../types/geo";
import type { AnalyticsTargetActualPoint } from "../types/analytics";
import type { LeagueItem } from "../types/fiscal";
import type { ClassificationMethod } from "../lib/classify";

export type MapStatus = "loading" | "success" | "empty" | "error";

export interface RegionStat {
  regionId: string;
  name: string;
  /** Gross amount; null for the public role (the server omits it). */
  value: number | null;
  classIndex: number;
  classLabel: string;
}

interface MapPageProps {
  period: string | undefined;
  isPublic: boolean;
  status: MapStatus;
  featureCollection: ChoroplethResponse | null;
  /** `dataUpdatedAt` of the choropleth query (ms epoch, 0 when never fetched). */
  dataUpdatedAt: number;
  /** The last background refetch failed; the map still shows the previous successful data. */
  staleError?: boolean;
  /** Classification currently applied to `featureCollection`/`legend`. */
  classification?: ClassificationMethod;
  onClassificationChange?: (method: ClassificationMethod) => void;
  /** Set when the Kuantil | Jenks switch must be disabled (public role). */
  classificationDisabledReason?: string | null;
  legend: LegendItem[];
  legendHighlight: LegendItem | null;
  activeRegion: RegionStat | null;
  selectedRegionName: string | null;
  onRegionFocus: (region: RegionStat | null) => void;
  onHoverLegend: (item: LegendItem | null) => void;
  onRetry: () => void;
}

const DEFAULT_CENTER: [number, number] = [-2.5, 118];
const DEFAULT_ZOOM = 5;
const QUICK_PILL_COUNT = 8;
const PANEL_TOP = 3;
const FALLBACK_COLOR = "#0f4c5c";

type FiscalSortKey = "rank" | "name" | "target" | "actual" | "achievement" | "yoy";

function fiscalSortValue(row: AnalyticsTargetActualPoint, key: FiscalSortKey) {
  if (key === "rank") return row.rank;
  if (key === "name") return row.regionName;
  if (key === "target") return row.target;
  if (key === "actual") return row.actual;
  if (key === "achievement") return row.achievementPercentage;
  return row.yoyPercentage;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toRegionStat(properties: ChoroplethFeatureProperties): RegionStat {
  return {
    regionId: properties.regionId,
    name: properties.name,
    value: typeof properties.value === "number" ? properties.value : null,
    classIndex: properties.classIndex,
    classLabel: properties.classLabel
  };
}

/** SVG path of the filled gauge arc on the 0-100% semicircle (centre 50,50, radius 40). */
function arcPath(percentage: number): string {
  const clamped = Math.max(0, Math.min(100, percentage));
  const angle = Math.PI * (1 - clamped / 100);
  const x = 50 + 40 * Math.cos(angle);
  const y = 50 - 40 * Math.sin(angle);
  return `M 10 50 A 40 40 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`;
}

/** Fits the map to the polygons whenever the period/role (fitKey) changes. */
function FitBounds({ data, fitKey }: { data: ChoroplethResponse; fitKey: string }) {
  const map = useMap();
  const dataRef = useRef(data);
  useLayoutEffect(() => {
    dataRef.current = data;
  });

  useEffect(() => {
    const bounds = L.geoJSON(dataRef.current as unknown as GeoJsonObject).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [16, 16] });
    }
  }, [map, fitKey]);

  return null;
}

/**
 * Keeps Leaflet in sync with its container: the map card height is viewport
 * based and the sidebar can collapse, so the container resizes without a
 * window resize. `invalidateSize` removes the grey gutter; a width change
 * (sidebar collapse, rotation) also re-fits the polygons. Height-only changes
 * (mobile address bar) keep the user's pan/zoom.
 */
function InvalidateOnResize({ data }: { data: ChoroplethResponse }) {
  const map = useMap();
  const dataRef = useRef(data);
  useLayoutEffect(() => {
    dataRef.current = data;
  });

  useEffect(() => {
    const container = map.getContainer();
    if (typeof ResizeObserver === "undefined") return;
    let lastWidth = container.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        map.invalidateSize({ pan: false });
        const width = container.clientWidth;
        if (width === lastWidth) return;
        lastWidth = width;
        const bounds = L.geoJSON(dataRef.current as unknown as GeoJsonObject).getBounds();
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [16, 16] });
      });
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [map]);

  return null;
}

function PanelMessage({ tone = "muted", children, onRetry }: { tone?: "muted" | "error"; children: ReactNode; onRetry?: () => void }) {
  return (
    <div
      className={`rounded-2xl border p-4 text-center text-xs font-semibold ${
        tone === "error"
          ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
          : "border-slate-100 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400"
      }`}
      role={tone === "error" ? "alert" : undefined}
    >
      <p>{children}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 rounded-full bg-rose-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-rose-500"
        >
          Coba lagi
        </button>
      )}
    </div>
  );
}

/** Body shown in place of panel rows while the map itself is not in the success state. */
function MapStatusMessage({ status, onRetry }: { status: Exclude<MapStatus, "success">; onRetry: () => void }) {
  if (status === "loading") return <PanelMessage>Memuat data…</PanelMessage>;
  if (status === "empty") return <PanelMessage>Belum ada data untuk periode ini.</PanelMessage>;
  return (
    <PanelMessage tone="error" onRetry={onRetry}>
      Gagal memuat
    </PanelMessage>
  );
}

const TIER_STYLES: Record<LeagueItem["tier"], { card: string; label: string }> = {
  gold: { card: "bg-amber-50/60 border-amber-200/80", label: "text-amber-800" },
  silver: { card: "bg-slate-50 border-slate-200", label: "text-slate-700" },
  bronze: { card: "bg-orange-50/60 border-orange-200/80", label: "text-orange-800" }
};

export function MapPage({
  period,
  isPublic,
  status,
  featureCollection,
  dataUpdatedAt,
  staleError = false,
  classification = "quantile",
  onClassificationChange,
  classificationDisabledReason = null,
  legend,
  legendHighlight,
  activeRegion,
  selectedRegionName,
  onRegionFocus,
  onHoverLegend,
  onRetry
}: MapPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const geoJsonRef = useRef<L.GeoJSON | null>(null);
  const [selectedQuickRegion, setSelectedQuickRegion] = useState<string | null>(null);
  const [view, setView] = useState<MapView>("peta");
  const { role } = useAdminAccess();
  const canUpload = hasMinimumRouteRole(role, "operator");
  const canReport = hasMinimumRouteRole(role, "viewer");
  const tiles = getTileConfig(useIsDarkClass() ? "dark" : "light");
  const classificationLabel = CLASSIFICATION_LABELS[classification];

  // Panels. `/analytics/overview` is viewer+ only and never requested for the
  // public role; its parameters equal AnalyticsPage's defaults so the cache
  // entry is shared with `/analytics`.
  const analytics = useAnalytics(
    { period, from: period, to: period, provinceIds: [], ranking: "total", amountBasis: "gross" },
    { enabled: !isPublic && Boolean(period) }
  );
  const watchlist = useWatchlist(period);
  const league = useLeague(period);
  const provinces = useRegions({ level: "province" });
  // Province column of the region table; same query key as the command palette, fetched only for the table.
  const regencies = useRegions({ level: "regency" }, { enabled: view === "tabel" && Boolean(featureCollection) });
  const provinceNames = useMemo(() => {
    if (!regencies.data || !provinces.data) return undefined;
    const provinceById = new Map(provinces.data.map((province) => [province.id, province.name] as const));
    const lookup: Record<string, string> = {};
    for (const regency of regencies.data) {
      const name = regency.parentId ? provinceById.get(regency.parentId) : undefined;
      if (name) lookup[regency.id] = name;
    }
    return lookup;
  }, [regencies.data, provinces.data]);

  const navigateWithCurrentQuery = (pathname: string) => {
    navigate({ pathname, search: location.search });
  };

  const regionLookup = useMemo(() => {
    if (!featureCollection) return new Map<string, RegionStat>();
    return new Map(
      featureCollection.features.map((feature) => [feature.properties.name, toRegionStat(feature.properties)] as const)
    );
  }, [featureCollection]);

  const totals = useMemo(() => {
    if (!featureCollection) return null;
    let gross = 0;
    let cut = 0;
    let reporting = 0;
    for (const feature of featureCollection.features) {
      const value = feature.properties.value;
      if (typeof value === "number") {
        gross += value;
        if (value > 0) reporting += 1;
      }
      if (typeof feature.properties.normalizedValue === "number") cut += feature.properties.normalizedValue;
    }
    return { gross, cut, net: gross - cut, reporting, regionCount: featureCollection.features.length };
  }, [featureCollection]);

  useEffect(() => {
    setSelectedQuickRegion(selectedRegionName && regionLookup.has(selectedRegionName) ? selectedRegionName : null);
  }, [regionLookup, selectedRegionName]);

  const getColor = useCallback(
    (classIndex: number) => legend.find((item) => item.classIndex === classIndex)?.color ?? legend[0]?.color ?? FALLBACK_COLOR,
    [legend]
  );

  const styleFor = useCallback(
    (properties: ChoroplethFeatureProperties | undefined) => {
      const name = properties?.name ?? "";
      const classIndex = properties?.classIndex ?? 0;
      const isSelected = selectedQuickRegion ? name === selectedQuickRegion : false;
      const inRange = legendHighlight ? legendHighlight.classIndex === classIndex : true;
      return {
        fillColor: getColor(classIndex),
        color: isSelected ? "#0284c7" : inRange ? "#059669" : "#64748b",
        weight: isSelected ? 3.5 : inRange ? 2 : 1,
        fillOpacity: isSelected ? 0.85 : legendHighlight ? (inRange ? 0.75 : 0.2) : 0.65,
        opacity: 0.95
      };
    },
    [getColor, legendHighlight, selectedQuickRegion]
  );

  // Leaflet handlers are bound once per layer mount; read the latest state through refs.
  const styleForRef = useRef(styleFor);
  const selectedQuickRegionRef = useRef(selectedQuickRegion);
  const isPublicRef = useRef(isPublic);
  const classificationLabelRef = useRef(classificationLabel);
  useLayoutEffect(() => {
    styleForRef.current = styleFor;
    selectedQuickRegionRef.current = selectedQuickRegion;
    isPublicRef.current = isPublic;
    classificationLabelRef.current = classificationLabel;
  });

  useEffect(() => {
    const layer = geoJsonRef.current;
    if (!layer) return;
    layer.eachLayer((leafletLayer) => {
      const pathLayer = leafletLayer as L.Path & { feature?: Feature };
      pathLayer.setStyle(styleFor(pathLayer.feature?.properties as ChoroplethFeatureProperties | undefined));
    });
  }, [styleFor, featureCollection]);

  useEffect(() => {
    if (status !== "success" || regionLookup.size === 0) {
      onRegionFocus(null);
      return;
    }
    if (selectedQuickRegion && regionLookup.has(selectedQuickRegion)) {
      onRegionFocus(regionLookup.get(selectedQuickRegion)!);
      return;
    }
    // Viewer: highest value. Public: no values, so the stable sort keeps the first feature.
    const sorted = [...regionLookup.values()].sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
    if (sorted[0]) {
      onRegionFocus(sorted[0]);
    }
  }, [status, regionLookup, onRegionFocus, selectedQuickRegion]);

  const handleEachFeature = (feature: Feature, layer: L.Layer) => {
    const pathLayer = layer as L.Path & { feature?: Feature };
    const properties = feature.properties as ChoroplethFeatureProperties;
    const region = toRegionStat(properties);

    pathLayer.on({
      mouseover: (event: LeafletMouseEvent) => {
        pathLayer.setStyle({
          weight: 3,
          color: "#0284c7",
          fillOpacity: 0.85
        });
        const showAmount = !isPublicRef.current && typeof region.value === "number";
        const valueText = showAmount ? formatCurrency(region.value as number) : region.classLabel;
        const hint = showAmount ? "Klik / sorot untuk rincian potongan 15%" : `Kelas ${classificationLabelRef.current.toLowerCase()} wilayah`;
        pathLayer
          .bindTooltip(
            `<div class="p-1.5">
              <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-700 font-['Outfit']">${escapeHtml(region.name)}</div>
              <div class="text-sm font-extrabold text-slate-900 font-['JetBrains_Mono'] mt-0.5">${escapeHtml(valueText)}</div>
              <div class="text-[10px] text-slate-500 mt-1 border-t border-slate-200 pt-1">${hint}</div>
            </div>`,
            {
              direction: "top",
              offset: L.point(0, -10),
              opacity: 1,
              sticky: true,
              className: "leaflet-popup-content-wrapper"
            }
          )
          .openTooltip(event.latlng);
        onRegionFocus(region);
      },
      mouseout: () => {
        pathLayer.closeTooltip();
        if (selectedQuickRegionRef.current !== region.name) {
          onRegionFocus(null);
        }
        pathLayer.setStyle(styleForRef.current(properties));
      }
    });
  };

  // Quick pills: top regions by value (viewer); public has no values to rank by.
  const quickRegionNames = useMemo(() => {
    if (isPublic) return selectedQuickRegion ? [selectedQuickRegion] : [];
    const names = [...regionLookup.values()]
      .filter((region) => typeof region.value === "number")
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
      .slice(0, QUICK_PILL_COUNT)
      .map((region) => region.name);
    if (selectedQuickRegion && !names.includes(selectedQuickRegion)) names.push(selectedQuickRegion);
    return names;
  }, [isPublic, regionLookup, selectedQuickRegion]);

  const updateRegionQuery = (name: string | null) => {
    const nextParams = new URLSearchParams(location.search);
    if (name) {
      nextParams.set("region", name);
    } else {
      nextParams.delete("region");
    }
    const nextSearch = nextParams.toString();
    navigate({ pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : "" });
  };

  /** Shared by the quick pills and the region table so map and table select the same region. */
  const selectRegion = (name: string) => {
    setSelectedQuickRegion(name);
    const region = regionLookup.get(name);
    if (region) onRegionFocus(region);
    updateRegionQuery(name);
  };

  const handleTableRegionFocus = (name: string | null) => {
    const region = name ? regionLookup.get(name) : undefined;
    if (region) {
      onRegionFocus(region);
    } else if (selectedQuickRegion && regionLookup.has(selectedQuickRegion)) {
      onRegionFocus(regionLookup.get(selectedQuickRegion)!);
    }
  };

  const focusPeriodSelect = () => {
    document.querySelector<HTMLElement>('[aria-label="Pilih periode"]')?.focus();
  };

  // ---- KPI row -----------------------------------------------------------
  const mapStatusText = (): string | null => {
    if (status === "loading") return "—";
    if (status === "error") return "Gagal memuat";
    if (status === "empty" || !totals) return "Belum ada data";
    return null;
  };
  // Cards 1-3: the public role never sees rupiah, whatever is cached.
  const kpiStatusText = isPublic ? "Data terbatas" : mapStatusText();
  const yoyPoint = analytics.data?.yoyComparison[0];
  // Hidden for public, while showing a previous period's placeholder, and when
  // there is no prior-year data (the server then reports 0% growth).
  const yoyGrowth =
    !isPublic &&
    status === "success" &&
    !analytics.isPlaceholderData &&
    yoyPoint &&
    typeof yoyPoint.growthPercentage === "number" &&
    typeof yoyPoint.previousActual === "number" &&
    yoyPoint.previousActual !== 0
      ? yoyPoint.growthPercentage
      : null;
  const provinceCountText = provinces.data
    ? `${provinces.data.length} Provinsi`
    : provinces.isError
      ? "Gagal memuat"
      : "—";
  const regencyCountText = mapStatusText() ?? `${totals?.regionCount ?? 0} Kab / Kota`;

  // ---- FiscalView + gauge (viewer+) --------------------------------------
  const analyticsReady = Boolean(analytics.data) && !analytics.isPlaceholderData;
  const fiscalRows = useMemo(() => {
    if (!analytics.data) return [];
    return [...analytics.data.targetVsActual]
      .sort((a, b) => (a.rank ?? Number.POSITIVE_INFINITY) - (b.rank ?? Number.POSITIVE_INFINITY))
      .slice(0, 5);
  }, [analytics.data]);
  const gauge = useMemo(() => {
    if (!analytics.data) return null;
    let sumActual = 0;
    let sumTarget = 0;
    for (const row of analytics.data.targetVsActual) {
      if (typeof row.actual === "number" && typeof row.target === "number") {
        sumActual += row.actual;
        sumTarget += row.target;
      }
    }
    return sumTarget > 0 ? (sumActual / sumTarget) * 100 : null;
  }, [analytics.data]);
  const { sort: fiscalSort, toggleSort: toggleFiscalSort } = useSortState<FiscalSortKey>();
  const sortedFiscalRows = useMemo(
    () => sortRows(fiscalRows, fiscalSort.key, fiscalSort.dir, fiscalSortValue),
    [fiscalRows, fiscalSort.key, fiscalSort.dir]
  );
  const hasTargets = fiscalRows.some((row) => typeof row.target === "number" && row.target > 0);

  const renderAnalyticsState = (): ReactNode | null => {
    if (status !== "success") return <MapStatusMessage status={status} onRetry={onRetry} />;
    if (analytics.isError && !analytics.data) {
      return (
        <PanelMessage tone="error" onRetry={() => void analytics.refetch()}>
          Gagal memuat
        </PanelMessage>
      );
    }
    if (!analyticsReady) return <PanelMessage>Memuat data…</PanelMessage>;
    return null;
  };

  // ---- DefisitWatch --------------------------------------------------------
  const alerts = useMemo(
    () => (watchlist.data ?? []).filter((item) => item.category !== "green").sort((a, b) => b.irf - a.irf),
    [watchlist.data]
  );

  // ---- RankFin ---------------------------------------------------------------
  const leagueTop = useMemo(
    () => [...(league.data ?? [])].sort((a, b) => a.rank - b.rank).slice(0, PANEL_TOP),
    [league.data]
  );
  const goldCount = (league.data ?? []).filter((item) => item.tier === "gold").length;

  const reloadAll = () => {
    for (const key of ["periods", "choropleth", "watchlist", "league", "analytics-overview"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const periodLabel = formatPeriod(period);
  // Stale KPIs say when their numbers were last loaded successfully.
  const kpiTitle =
    staleError && dataUpdatedAt > 0 ? `Data terakhir berhasil dimuat: ${formatUpdatedAt(new Date(dataUpdatedAt).toISOString())}` : undefined;
  const iconButtonLight =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 transition dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700";
  const kpiCardLight =
    "rounded-[24px] bg-white border border-slate-100 p-3 sm:p-5 shadow-xs flex flex-col justify-between space-y-3 sm:space-y-4 hover:shadow-md transition dark:border-slate-800 dark:bg-slate-900";
  const kpiValueLight = "text-xl sm:text-3xl font-extrabold text-slate-900 tracking-tight font-['Outfit'] tabular-nums dark:text-slate-100";
  const panelCard = "rounded-[24px] bg-white border border-slate-100 p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900";
  const mapReady = status === "success";

  return (
    <div className="space-y-6">
      {/* Petakeu Executive Dashboard Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 tracking-tight font-['Outfit'] dark:text-slate-100">
            Dasbor Intelijen Fiskal Daerah
          </h1>
          <p className="text-sm text-slate-500 font-medium mt-1 dark:text-slate-400">
            Pemantauan realisasi penerimaan fiskal daerah, setoran 85% Himbara, dan potongan wajib 15% Pemda berdasarkan data unggahan terkonfirmasi terakhir.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SavedViewsMenu page="map" isPublic={isPublic} />
          {canUpload && (
            <button
              type="button"
              onClick={() => navigateWithCurrentQuery("/uploads")}
              className="rounded-full bg-brand-primary hover:bg-brand-primary-active text-white px-5 py-2.5 text-sm font-semibold shadow-xs transition active:scale-95 flex items-center gap-2"
            >
              <UploadCloud className="h-4 w-4" />
              <span>Unggah Excel Data</span>
            </button>
          )}
          {canReport && (
            <button
              type="button"
              onClick={() => navigateWithCurrentQuery("/reports")}
              aria-label="Buka halaman laporan untuk periode ini"
              className="rounded-full border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-5 py-2.5 text-sm font-semibold shadow-xs transition active:scale-95 flex items-center gap-2 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <FileText className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Buat Laporan</span>
            </button>
          )}
        </div>
      </div>

      {/* New red IRF alerts (viewer+ only; the banner gates itself on role) */}
      <AlertBanner isPublic={isPublic} />

      {staleError && (
        <div
          role="alert"
          data-testid="map-stale-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            Pembaruan gagal; menampilkan data sebelumnya
            {kpiTitle ? ` (${kpiTitle.charAt(0).toLowerCase()}${kpiTitle.slice(1)})` : ""}.
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full border border-amber-300 bg-white px-3 py-1 font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-100"
          >
            Coba lagi
          </button>
        </div>
      )}

      {/* Below lg the map card is lifted above the KPI cards (the main grid and its
          left column use display: contents so the card becomes a flex item here). */}
      <div className="flex flex-col gap-6" data-testid="map-layout">
      {/* Row 1: 4 Financial KPI Stat Cards (2×2 below lg) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5" data-testid="kpi-grid">
        {/* Card 1: Total Realisasi Nominal (Dark Green Highlight) */}
        <div className="relative overflow-hidden rounded-[24px] bg-brand-primary p-3 sm:p-5 text-white shadow-md flex flex-col justify-between space-y-3 sm:space-y-4" title={kpiTitle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-semibold text-emerald-100/90">Total Realisasi Nominal</span>
            <button
              type="button"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition"
              aria-label="Detail Realisasi Nominal"
            >
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
          <div>
            <span className="text-xl sm:text-3xl font-extrabold tracking-tight font-['Outfit'] tabular-nums" data-testid="kpi-gross">
              {kpiStatusText ?? formatCurrencyCompact(totals?.gross)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {yoyGrowth !== null && (
              <span
                role="img"
                title="Tahun ke tahun"
                aria-label={`Pertumbuhan tahun ke tahun ${formatPercent(yoyGrowth, true)}`}
                className="inline-flex items-center gap-1 rounded-full bg-brand-primary-hover px-2.5 py-0.5 text-[11px] font-bold text-emerald-200 border border-emerald-400/20"
                data-testid="kpi-yoy"
              >
                <span>{formatPercent(yoyGrowth, true)}</span>
                <span>YoY</span>
              </span>
            )}
            <span className="text-xs text-emerald-100/80 font-medium">Total periode {periodLabel}</span>
          </div>
        </div>

        {/* Card 2: Setoran Bersih 85% Himbara */}
        <div className={kpiCardLight} title={kpiTitle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">Setoran Bersih (85%)</span>
            <button type="button" className={iconButtonLight} aria-label="Detail Setoran Bersih">
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
          <div>
            <span className={kpiValueLight} data-testid="kpi-net">
              {kpiStatusText ?? formatCurrencyCompact(totals?.net)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
              <span>85%</span>
            </span>
            <span className="text-xs text-slate-500 font-medium dark:text-slate-400">85% dari total periode</span>
          </div>
        </div>

        {/* Card 3: Potongan Wajib 15% Pemda */}
        <div className={kpiCardLight} title={kpiTitle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">Potongan Wajib (15%)</span>
            <button type="button" className={iconButtonLight} aria-label="Detail Potongan 15%">
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
          <div>
            <span className={kpiValueLight} data-testid="kpi-cut">
              {kpiStatusText ?? formatCurrencyCompact(totals?.cut)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-cyan-50 border border-cyan-200 px-2.5 py-0.5 text-[11px] font-bold text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300">
              <span>15%</span>
            </span>
            <span className="text-xs text-slate-500 font-medium dark:text-slate-400">15% dari total periode</span>
          </div>
        </div>

        {/* Card 4: Total Wilayah Spasial */}
        <div className={kpiCardLight} title={kpiTitle}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200">Total Wilayah Spasial</span>
            <button type="button" className={iconButtonLight} aria-label="Detail Wilayah Spasial">
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
          <div>
            <span className={kpiValueLight}>{provinceCountText}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-600 font-semibold bg-slate-100 px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {regencyCountText}
            </span>
          </div>
        </div>
      </div>

      {/* Row 2 & 3: Main 3-Column Dashboard Grid */}
      <div className="contents lg:grid lg:grid-cols-12 lg:gap-5">
        {/* Left / Main Section (6 Columns) */}
        <div className="contents lg:block lg:col-span-6 lg:space-y-5">
          {/* Card A: Peta Panas Realisasi Spasial (Leaflet Choropleth Map) */}
          <div className={`${panelCard} space-y-4 order-first lg:order-none`} data-testid="map-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 font-['Outfit'] dark:text-slate-100">Peta Panas Realisasi Spasial</h2>
                <p className="text-xs text-slate-400 font-medium">
                  Kelas {classificationLabel.toLowerCase()} realisasi per kabupaten/kota, {periodLabel}.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                  data-testid="map-classification-badge"
                >
                  Klasifikasi {classificationLabel}
                </span>
                <MapViewToggle value={view} onChange={setView} />
              </div>
            </div>

            {/* Interactive Leaflet Map Container (or the accessible region table) */}
            <div className="relative h-[52vh] min-h-[320px] md:h-[60vh] lg:h-[calc(100vh-300px)] lg:min-h-[520px] w-full rounded-2xl overflow-hidden border border-slate-200/80 bg-slate-50 dark:border-slate-700 dark:bg-slate-950" data-testid="map-canvas">
              {status === "loading" && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/80 backdrop-blur-xs dark:bg-slate-950/80">
                  <div className="flex flex-col items-center gap-2">
                    <div className="h-8 w-8 animate-spin rounded-full border-3 border-emerald-600 border-t-transparent" />
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Memuat Peta Spasial...</span>
                  </div>
                </div>
              )}

              {status === "empty" && (
                <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white/90 p-6 text-center dark:bg-slate-950/90" data-testid="map-empty">
                  <MapPin className="h-8 w-8 text-amber-500 mb-2" aria-hidden="true" />
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Belum Ada Data Peta</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Tidak ditemukan catatan realisasi pendapatan untuk periode ini.</p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={focusPeriodSelect}
                      className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      Pilih periode lain
                    </button>
                    {canUpload && (
                      <button
                        type="button"
                        onClick={() => navigateWithCurrentQuery("/uploads")}
                        className="min-h-11 rounded-xl bg-brand-primary px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-brand-primary-active"
                      >
                        Unggah data
                      </button>
                    )}
                  </div>
                </div>
              )}

              {status === "error" && (
                <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white/90 p-6 text-center dark:bg-slate-950/90">
                  <RefreshCcw className="h-8 w-8 text-rose-500 mb-2" aria-hidden="true" />
                  <p className="text-sm font-bold text-rose-600">Terjadi Kendala Memuat Lapisan Peta</p>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="mt-2 rounded-xl bg-rose-600 px-4 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-rose-500"
                  >
                    Muat Ulang Data Peta
                  </button>
                </div>
              )}

              {featureCollection && view === "tabel" && (
                <div className="absolute inset-0 overflow-hidden bg-white p-3 dark:bg-slate-900" aria-hidden={!mapReady || undefined} inert={!mapReady || undefined}>
                  <RegionTable
                    features={featureCollection.features}
                    legend={legend}
                    selectedRegionName={selectedQuickRegion}
                    isPublic={isPublic}
                    onSelectRegion={selectRegion}
                    onRegionFocus={handleTableRegionFocus}
                    provinceNames={provinceNames}
                  />
                </div>
              )}

              {featureCollection && view === "peta" && (
                <div className="h-full w-full" data-testid="map-surface" aria-hidden={!mapReady || undefined} inert={!mapReady || undefined}>
                  <MapContainer center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} className="h-full w-full" zoomControl={false}>
                    <TileLayer key={tiles.url} attribution={tiles.attribution} url={tiles.url} />
                    <GeoJSON
                      key={`${period ?? ""}:${isPublic}:${classification}`}
                      data={featureCollection as unknown as GeoJsonObject}
                      attribution={BOUNDARY_ATTRIBUTION_HTML}
                      style={(feature) => styleFor(feature?.properties as ChoroplethFeatureProperties | undefined)}
                      onEachFeature={handleEachFeature}
                      ref={(layer) => {
                        if (layer) {
                          geoJsonRef.current = layer as unknown as L.GeoJSON;
                        }
                      }}
                    />
                    <FitBounds data={featureCollection} fitKey={`${period ?? ""}:${isPublic}`} />
                    <InvalidateOnResize data={featureCollection} />
                  </MapContainer>
                </div>
              )}

              {/* HUDs only over a loaded map: never under the loading/empty/error overlays. */}
              {mapReady && view === "peta" && (
                <>
                  {/* Floating Top-Right Info HUD */}
                  <div className="absolute top-3 right-3 z-20 pointer-events-auto max-w-[240px]">
                    <InfoCard
                      regionName={activeRegion?.name ?? "-"}
                      value={activeRegion && typeof activeRegion.value === "number" ? formatCurrency(activeRegion.value) : "—"}
                      rawAmount={activeRegion?.value ?? null}
                      restricted={isPublic}
                      trend={activeRegion ? activeRegion.classLabel : null}
                    />
                  </div>

                  {/* Floating Bottom-Right Legend HUD */}
                  <div className="absolute bottom-3 right-3 z-20 pointer-events-auto max-w-[240px]">
                    <LegendCard
                      items={legend}
                      loading={false}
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

            {/* Quick Region Pills */}
            <div className="flex items-center gap-2 overflow-x-auto pt-1 pb-1 scrollbar-none">
              <span className="text-xs font-bold text-slate-500 shrink-0 flex items-center gap-1 dark:text-slate-400">
                <Filter className="h-3.5 w-3.5 text-emerald-600" />
                <span>Filter Wilayah:</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedQuickRegion(null);
                  onRegionFocus(null);
                  updateRegionQuery(null);
                }}
                className={`rounded-full px-3 py-1 text-xs font-bold transition shrink-0 ${
                  selectedQuickRegion === null
                    ? "bg-brand-primary text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                }`}
              >
                Semua Wilayah
              </button>
              {quickRegionNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => selectRegion(name)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition shrink-0 ${
                    selectedQuickRegion === name
                      ? "bg-brand-primary text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>

          {/* Card B: FiscalView Ranking Table (viewer+) */}
          {!isPublic && (
            <div className={`${panelCard} space-y-4`}>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 font-['Outfit'] dark:text-slate-100">Peringkat Realisasi Penerimaan (FiscalView)</h2>
                  <p className="text-xs text-slate-400 font-medium">
                    Realisasi vs target yang diunggah per kabupaten/kota, {periodLabel}.
                  </p>
                </div>
                <span className="text-xs font-bold text-slate-500 bg-slate-100 px-3 py-1 rounded-full border border-slate-200">
                  5 Daerah Teratas
                </span>
              </div>

              {renderAnalyticsState() ??
                (fiscalRows.length === 0 || !hasTargets ? (
                  <PanelMessage>Belum ada target untuk periode ini.</PanelMessage>
                ) : (
                  <div className="overflow-x-auto" tabIndex={0} aria-label="Tabel peringkat realisasi terhadap target">
                    <table className="w-full text-left text-xs font-medium text-slate-600 dark:text-slate-300">
                      <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-y border-slate-100 dark:border-slate-800 dark:bg-slate-800">
                        <tr>
                          <SortableHeader label="Peringkat" sortKey="rank" sort={fiscalSort} onSort={toggleFiscalSort} className="px-3 py-2.5" />
                          <SortableHeader label="Daerah" sortKey="name" sort={fiscalSort} onSort={toggleFiscalSort} className="px-3 py-2.5" />
                          <SortableHeader label="Target (Rp)" sortKey="target" sort={fiscalSort} onSort={toggleFiscalSort} firstDir="desc" className="px-3 py-2.5" />
                          <SortableHeader label="Realisasi (Rp)" sortKey="actual" sort={fiscalSort} onSort={toggleFiscalSort} firstDir="desc" className="px-3 py-2.5" />
                          <SortableHeader label="% Capai" sortKey="achievement" sort={fiscalSort} onSort={toggleFiscalSort} firstDir="desc" className="px-3 py-2.5" />
                          <SortableHeader label="vs bulan lalu" sortKey="yoy" sort={fiscalSort} onSort={toggleFiscalSort} firstDir="desc" className="px-3 py-2.5" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sortedFiscalRows.map((row, index) => (
                          <tr key={row.regionId ?? `${row.regionName}-${index}`} className="hover:bg-slate-50/80 transition">
                            <td className="px-3 py-2.5 font-bold text-slate-900">#{row.rank ?? index + 1}</td>
                            <td className="px-3 py-2.5 font-bold text-slate-900">{row.regionName}</td>
                            <td className="px-3 py-2.5 text-slate-500">{formatAmountFull(row.target)}</td>
                            <td className="px-3 py-2.5 font-bold text-emerald-800">{formatAmountFull(row.actual)}</td>
                            <td className="px-3 py-2.5">
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800 border border-emerald-200">
                                {formatPercent(row.achievementPercentage)}
                              </span>
                            </td>
                            <td
                              className={`px-3 py-2.5 font-semibold ${
                                typeof row.yoyPercentage === "number" && row.yoyPercentage < 0 ? "text-rose-700" : "text-emerald-700"
                              }`}
                            >
                              {formatPercent(row.yoyPercentage, true)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
            </div>
          )}
        </div>

        {/* Middle Section (3 Columns) */}
        <div className="lg:col-span-3 space-y-5">
          {/* Card C: DefisitWatch Early Warning */}
          <div className={`${panelCard} flex flex-col justify-between space-y-4`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-500" />
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider font-['Outfit'] dark:text-slate-100">DefisitWatch</h2>
              </div>
              {status === "success" && watchlist.data && (
                <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                  {alerts.length} Alert
                </span>
              )}
            </div>

            <div className="space-y-2.5">
              {status !== "success" ? (
                <MapStatusMessage status={status} onRetry={onRetry} />
              ) : watchlist.isError && !watchlist.data ? (
                <PanelMessage tone="error" onRetry={() => void watchlist.refetch()}>
                  Gagal memuat
                </PanelMessage>
              ) : !watchlist.data ? (
                <PanelMessage>Memuat data…</PanelMessage>
              ) : alerts.length === 0 ? (
                <PanelMessage>Tidak ada daerah dalam status waspada.</PanelMessage>
              ) : (
                alerts.slice(0, PANEL_TOP).map((item) => (
                  <div key={item.regionId} className="p-3 rounded-2xl bg-slate-50 border border-slate-100 space-y-1 dark:border-slate-800 dark:bg-slate-800/60">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{item.regionName}</span>
                      <span
                        className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                          item.category === "red"
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}
                      >
                        {RISK_CATEGORY_LABELS[item.category]} · IRF {item.irf}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-tight">{item.topReason}</p>
                  </div>
                ))
              )}
            </div>

            {!isPublic && (
              <button
                type="button"
                onClick={() => navigateWithCurrentQuery("/analytics")}
                className="w-full rounded-full bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 border border-amber-300 py-2.5 px-4 text-xs font-bold transition active:scale-95 flex items-center justify-center gap-2"
              >
                <TrendingUp className="h-4 w-4 text-amber-700" />
                <span>Lihat Detail Daftar Pantau</span>
              </button>
            )}
          </div>

          {/* Card D: Capaian Realisasi Bulan Ini (viewer+) */}
          {!isPublic && (
            <div className={`${panelCard} flex flex-col items-center text-center justify-between space-y-4`}>
              <div className="w-full text-left">
                <h2 className="text-lg font-bold text-slate-900 font-['Outfit'] dark:text-slate-100">Capaian Realisasi Bulan Ini</h2>
                <p className="text-xs text-slate-400 font-medium">Realisasi vs target {periodLabel}</p>
              </div>

              {renderAnalyticsState() ?? (
                <>
                  {/* Gauge Chart SVG */}
                  <div className="relative flex flex-col items-center justify-center py-2">
                    <svg className="w-44 h-24" viewBox="0 0 100 50" aria-hidden="true">
                      <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="var(--color-chart-grid)" strokeWidth="12" strokeLinecap="round" />
                      {gauge !== null && gauge > 0 && (
                        <path d={arcPath(gauge)} fill="none" stroke="var(--color-brand-primary)" strokeWidth="12" strokeLinecap="round" />
                      )}
                    </svg>
                    <div className="mt-[-28px]">
                      <span className="text-3xl font-extrabold text-slate-900 tracking-tight font-['Outfit'] tabular-nums dark:text-slate-100" data-testid="gauge-value">
                        {formatPercent(gauge)}
                      </span>
                      <p className="text-[11px] text-slate-400 font-semibold">
                        {gauge === null ? "Belum ada target untuk periode ini" : "Tercapai dari target"}
                      </p>
                    </div>
                  </div>

                  {/* Status Legend */}
                  <div className="flex items-center justify-center gap-3 pt-2 text-[10px] font-bold text-slate-600 border-t border-slate-100 w-full">
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-brand-primary" />
                      Tercapai
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-slate-300" />
                      Sisa target
                    </span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Card D2: Capaian target tahun berjalan (YTD) */}
          {period ? <YtdTargetGauge period={period} publicMode={isPublic} /> : null}
        </div>

        {/* Right Section (3 Columns) */}
        <div className="lg:col-span-3 space-y-5">
          {/* Card E: RankFin Liga Kinerja Finansial */}
          <div className={`${panelCard} space-y-4`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trophy className="h-5 w-5 text-amber-500" />
                <h2 className="text-lg font-bold text-slate-900 font-['Outfit'] dark:text-slate-100">RankFin Liga</h2>
              </div>
              {status === "success" && league.data && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-extrabold text-amber-800">
                  {goldCount} Emas
                </span>
              )}
            </div>

            <div className="space-y-3">
              {status !== "success" ? (
                <MapStatusMessage status={status} onRetry={onRetry} />
              ) : league.isError && !league.data ? (
                <PanelMessage tone="error" onRetry={() => void league.refetch()}>
                  Gagal memuat
                </PanelMessage>
              ) : !league.data ? (
                <PanelMessage>Memuat data…</PanelMessage>
              ) : leagueTop.length === 0 ? (
                <PanelMessage>Belum ada peringkat untuk periode ini.</PanelMessage>
              ) : (
                leagueTop.map((item) => {
                  const tierStyle = TIER_STYLES[item.tier] ?? TIER_STYLES.silver;
                  return (
                    <div key={item.regionId} className={`p-3 rounded-2xl border space-y-1 ${tierStyle.card}`}>
                      <span className={`text-[10px] font-extrabold uppercase font-['Outfit'] ${tierStyle.label}`}>
                        #{item.rank} · {LEAGUE_TIER_LABELS[item.tier] ?? "—"}
                      </span>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">{item.regionName}</h4>
                      <p className="text-[11px] text-slate-500">
                        Skor {item.score} - {item.badges.length > 0 ? item.badges.join(", ") : LEAGUE_TIER_LABELS[item.tier] ?? "—"}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Card F: Status Data */}
          <div className="relative overflow-hidden rounded-[24px] bg-brand-primary p-5 text-white shadow-md flex flex-col justify-between space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-emerald-100/90">Status Data</span>
              <Activity className="h-4 w-4 text-emerald-300" />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs border-b border-emerald-700/60 pb-1.5">
                <span className="text-emerald-200">Periode</span>
                <span className="font-bold text-white font-['JetBrains_Mono']">{periodLabel}</span>
              </div>
              <div className="flex justify-between items-center text-xs border-b border-emerald-700/60 pb-1.5">
                <span className="text-emerald-200">Daerah melapor</span>
                <span className="font-bold text-white font-['JetBrains_Mono']">
                  {status !== "success" || !totals
                    ? "—"
                    : isPublic
                      ? `${totals.regionCount} daerah`
                      : `${totals.reporting}/${totals.regionCount}`}
                </span>
              </div>
              <div className="flex justify-between items-center gap-2 text-xs">
                <span className="text-emerald-200">Pembaruan</span>
                <span className="font-bold text-emerald-300 font-['JetBrains_Mono'] text-right">
                  {dataUpdatedAt > 0 ? formatUpdatedAt(new Date(dataUpdatedAt).toISOString()) : "—"}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={reloadAll}
              className="w-full rounded-xl bg-white/10 hover:bg-white/20 py-2 px-3 text-center text-xs font-bold text-white transition active:scale-95 flex items-center justify-center gap-1.5"
            >
              <RefreshCcw className="h-3.5 w-3.5 text-emerald-300" />
              <span>Muat ulang data</span>
            </button>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
