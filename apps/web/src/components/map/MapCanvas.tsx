import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import L, { type LeafletMouseEvent } from "leaflet";
import { CircleMarker, GeoJSON, MapContainer, TileLayer, ZoomControl, useMap, useMapEvents } from "react-leaflet";

import { useBoundaries } from "../../hooks/useChoropleth";
import { COMPARISON_LABELS, describeAnomaly } from "../../lib/comparison";
import { formatCurrency } from "../../lib/format";
import { UNPUBLISHED_LABEL } from "../../lib/labels";
import { ZERO_CLASS, classColor } from "../../lib/map-palette";
import { BOUNDARY_ATTRIBUTION_HTML, getTileConfig } from "../../lib/map-tiles";
import { formatPercent } from "../analytics/analytics-utils";

import { missingLabel, toRegionStat, type RegionStat } from "./region-stat";
import { useIsDarkClass } from "./useIsDarkClass";

import type { Feature, GeoJsonObject } from "geojson";
import type { LegendItem } from "../dashboard/LegendCard";
import type { ComparisonMode } from "../../types/comparison";
import type { ChoroplethFeatureProperties, ChoroplethResponse } from "../../types/geo";

const DEFAULT_CENTER: [number, number] = [-2.5, 118];
const DEFAULT_ZOOM = 5;
const PATTERN_ID = "belum-lapor";
/** From here on the coarse boundaries of the whole country show their corners. */
const DETAIL_ZOOM = 8;

type Shapes = Omit<ChoroplethResponse, "metadata">;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Shows all polygons, again when others are shown, once their boundaries are
 * there. The container changes its size without a window resize: the card takes
 * its height from the window and from what is beside it, and the sidebar can
 * collapse. The map follows, but one that somebody has moved stays where it is
 * unless the width changes (sidebar, rotation).
 */
function Frame({ shapes, fitKey }: { shapes: Shapes; fitKey: string }) {
  const map = useMap();
  const latest = useRef(shapes);
  const fitted = useRef<string | null>(null);
  const own = useRef({ fitting: false, moved: false });
  useMapEvents({
    movestart: () => {
      if (!own.current.fitting) own.current.moved = true;
    }
  });
  const fit = useCallback(() => {
    const bounds = L.geoJSON(latest.current as GeoJsonObject).getBounds();
    if (!bounds.isValid()) return false;
    own.current = { fitting: true, moved: false };
    map.fitBounds(bounds, { padding: [8, 8], animate: false });
    own.current.fitting = false;
    return true;
  }, [map]);

  useEffect(() => {
    latest.current = shapes;
    if (fitted.current !== fitKey && fit()) fitted.current = fitKey;
  }, [shapes, fitKey, fit]);

  useEffect(() => {
    const container = map.getContainer();
    if (typeof ResizeObserver === "undefined") return;
    let lastWidth = container.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { moved } = own.current;
        own.current.fitting = true;
        map.invalidateSize({ pan: false });
        own.current.fitting = false;
        const width = container.clientWidth;
        if (!moved || width !== lastWidth) fit();
        lastWidth = width;
      });
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [map, fit]);

  return null;
}

/** Tells when the user has come close enough to see the difference. */
function WatchZoom({ onClose }: { onClose: () => void }) {
  const map = useMapEvents({ zoomend: () => map.getZoom() >= DETAIL_ZOOM && onClose() });
  return null;
}

const HINT_MS = 1_500;

/**
 * The map is in the middle of a page that scrolls. A wheel or a finger that
 * passes over it moves the page; with Ctrl, or two fingers, it moves the map.
 */
function CooperativeGestures() {
  const map = useMap();
  const [hint, setHint] = useState(false);
  useEffect(() => {
    // Before Leaflet's own listener, which sits on the container. Not passive, or the browser would not let that one keep the page still.
    const outside = map.getContainer().parentElement;
    if (!outside) return;
    let timer = 0;
    const onWheel = (event: WheelEvent) => {
      // A pinch on a touchpad arrives as a wheel with Ctrl.
      const meant = event.ctrlKey || event.metaKey;
      if (meant) map.scrollWheelZoom.enable();
      else map.scrollWheelZoom.disable();
      setHint(!meant);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHint(false), HINT_MS);
    };
    outside.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => {
      window.clearTimeout(timer);
      outside.removeEventListener("wheel", onWheel, { capture: true });
    };
  }, [map]);
  return hint ? (
    <div className="pointer-events-none absolute inset-x-0 bottom-8 z-[1000] flex justify-center" aria-hidden="true">
      <span className="rounded-full bg-slate-900/85 px-4 py-2 text-xs font-semibold text-white">Tahan Ctrl sambil menggulir untuk memperbesar peta</span>
    </div>
  ) : null;
}

function tooltipHtml(region: RegionStat, isPublic: boolean, comparison: ComparisonMode | undefined): string {
  const value = !region.reported ? missingLabel(isPublic) : !isPublic && region.value !== null ? formatCurrency(region.value) : region.classLabel;
  const note = region.unpublished
    ? UNPUBLISHED_LABEL
    : region.coverage
      ? `${region.coverage.reported} dari ${region.coverage.expected} kabupaten/kota melapor. Klik untuk membuka`
      : region.reported ? "Klik untuk memilih wilayah" : "Tidak ada laporan pada periode ini";
  const change = region.comparison?.percentage ?? null;
  return `<div class="p-1.5">
    <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-700 font-heading">${escapeHtml(region.name)}</div>
    <div class="text-sm font-extrabold text-slate-900 font-mono mt-0.5">${escapeHtml(value)}${change === null ? "" : ` <span class="text-xs font-bold">(${comparison ? `${COMPARISON_LABELS[comparison].short} ` : ""}${escapeHtml(formatPercent(change, true))})</span>`}</div>
    ${region.anomaly ? `<div class="mt-1 max-w-56 whitespace-normal text-[11px] font-semibold text-amber-800 dark:text-amber-300">${escapeHtml(describeAnomaly(region.anomaly))}</div>` : ""}
    <div class="text-[10px] text-slate-500 mt-1 border-t border-slate-200 pt-1">${escapeHtml(note)}</div>
  </div>`;
}

interface MapCanvasProps {
  data: ChoroplethResponse;
  /** Changes when a different collection is shown, so the polygons are drawn and fitted again. */
  layerKey: string;
  fitKey: string;
  isPublic: boolean;
  legend: LegendItem[];
  legendHighlight: LegendItem | null;
  selectedRegionName: string | null;
  /** Pointer moved onto a region, or off all of them. */
  onRegionHover: (region: RegionStat | null) => void;
  onSelectRegion: (name: string) => void;
}

/** The Leaflet choropleth. */
export function MapCanvas({ data, layerKey, fitKey, isPublic, legend, legendHighlight, selectedRegionName, onRegionHover, onSelectRegion }: MapCanvasProps) {
  const dark = useIsDarkClass();
  const tiles = getTileConfig(dark ? "dark" : "light");
  const geoJsonRef = useRef<L.GeoJSON | null>(null);
  const [close, setClose] = useState(false);
  const { level, parent } = data.metadata;
  /** All kabupaten/kota of the country at once. */
  const crowded = level === 2 && !parent;
  const boundaries = useBoundaries({ level, parent: parent?.id, detail: close && !parent });
  const shapes = useMemo<Shapes>(
    () => ({ type: "FeatureCollection", features: data.features.map((feature) => ({ ...feature, geometry: boundaries.data?.[feature.id] ?? null })) }),
    [data, boundaries.data]
  );

  const styleFor = useCallback(
    (properties: ChoroplethFeatureProperties | undefined): L.PathOptions => {
      const classIndex = properties?.classIndex ?? null;
      const isSelected = selectedRegionName !== null && properties?.name === selectedRegionName;
      const inRange = legendHighlight ? legendHighlight.classIndex === classIndex : true;
      const fillColor =
        classIndex === null ? `url(#${PATTERN_ID})` : legend.find((item) => item.classIndex === classIndex)?.color ?? legend[0]?.color ?? classColor(0);
      return {
        fillColor,
        // Borders in the colour of the ground: small kabupaten/kota would otherwise be all border.
        color: isSelected ? "#0284c7" : classIndex === null || classIndex === ZERO_CLASS ? "#94a3b8" : dark ? "#0f172a" : "#ffffff",
        weight: isSelected ? 3 : crowded ? 0.4 : 0.8,
        fillOpacity: isSelected ? 0.85 : !inRange ? 0.15 : classIndex === null ? 0.7 : 0.8,
        opacity: 0.95
      };
    },
    [legend, legendHighlight, selectedRegionName, dark, crowded]
  );

  // Leaflet handlers are bound once per layer mount; read the latest state through refs.
  const latest = useRef({ styleFor, isPublic, onRegionHover, onSelectRegion });
  useLayoutEffect(() => {
    latest.current = { styleFor, isPublic, onRegionHover, onSelectRegion };
  });

  useEffect(() => {
    geoJsonRef.current?.eachLayer((layer) => {
      const path = layer as L.Path & { feature?: Feature };
      path.setStyle(styleFor(path.feature?.properties as ChoroplethFeatureProperties | undefined));
    });
  }, [styleFor, shapes]);

  const bindFeature = (feature: Feature, layer: L.Layer) => {
    const path = layer as L.Path;
    const properties = feature.properties as ChoroplethFeatureProperties;
    const region = toRegionStat(properties);
    path.on({
      mouseover: (event: LeafletMouseEvent) => {
        path.setStyle({ weight: 3, color: "#0284c7", fillOpacity: 0.85 });
        path
          .bindTooltip(tooltipHtml(region, latest.current.isPublic, data.metadata.comparison?.mode), {
            direction: "top",
            offset: L.point(0, -10),
            opacity: 1,
            sticky: true,
            className: "leaflet-popup-content-wrapper"
          })
          .openTooltip(event.latlng);
        latest.current.onRegionHover(region);
      },
      mouseout: () => {
        path.closeTooltip();
        path.setStyle(latest.current.styleFor(properties));
        latest.current.onRegionHover(null);
      },
      click: () => latest.current.onSelectRegion(region.name)
    });
  };

  const flagged = data.features.filter((feature) => feature.properties.anomaly && !isPublic);

  return (
    <>
    {/* Leaflet draws SVG, and a pattern works from anywhere in the page. */}
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs>
        <pattern id={PATTERN_ID} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" className="fill-slate-200 dark:fill-slate-700" />
          <rect width="1.5" height="6" className="fill-slate-400 dark:fill-slate-500" />
        </pattern>
      </defs>
    </svg>
    <MapContainer center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} zoomSnap={0.25} zoomDelta={1} className="h-full w-full" zoomControl={false} scrollWheelZoom={false} dragging={!L.Browser.mobile}>
      <CooperativeGestures />
      <ZoomControl position="topleft" zoomInTitle="Perbesar peta" zoomOutTitle="Perkecil peta" />
      <TileLayer key={tiles.url} attribution={tiles.attribution} url={tiles.url} />
      <GeoJSON
        key={`${layerKey}:${boundaries.dataUpdatedAt}:${boundaries.isPlaceholderData}:${close}`}
        data={shapes as GeoJsonObject}
        attribution={BOUNDARY_ATTRIBUTION_HTML}
        style={(feature) => styleFor(feature?.properties as ChoroplethFeatureProperties | undefined)}
        onEachFeature={bindFeature}
        ref={(layer) => {
          geoJsonRef.current = layer as unknown as L.GeoJSON | null;
        }}
      />
      {/* The table names them for those who cannot see or point at these. */}
      {flagged.map(({ properties }) => (
        <CircleMarker
          key={`${layerKey}:${properties.regionId}`}
          center={[properties.centroid[1], properties.centroid[0]]}
          radius={crowded ? 3.5 : 6}
          interactive={false}
          pane="markerPane"
          pathOptions={{ color: "#ffffff", weight: crowded ? 1 : 2, fillColor: "#d97706", fillOpacity: 1 }}
        />
      ))}
      <Frame shapes={shapes} fitKey={fitKey} />
      <WatchZoom onClose={() => setClose(true)} />
    </MapContainer>
    {!boundaries.data && (
      <div role={boundaries.isError ? "alert" : "status"} className="absolute inset-x-0 bottom-8 z-[1000] mx-auto flex w-fit items-center gap-3 rounded-full bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow dark:bg-slate-800 dark:text-slate-200">
        {boundaries.isError ? "Batas wilayah gagal dimuat." : "Memuat batas wilayah…"}
        {boundaries.isError && <button type="button" className="font-bold text-emerald-700 underline dark:text-emerald-400" onClick={() => void boundaries.refetch()}>Coba lagi</button>}
      </div>
    )}
    </>
  );
}
