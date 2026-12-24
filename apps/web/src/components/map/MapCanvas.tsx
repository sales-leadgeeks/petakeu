import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import L, { type LeafletMouseEvent } from "leaflet";
import { GeoJSON, MapContainer, TileLayer, useMap } from "react-leaflet";

import { formatCurrency } from "../../lib/format";
import { UNPUBLISHED_LABEL } from "../../lib/labels";
import { BOUNDARY_ATTRIBUTION_HTML, getTileConfig } from "../../lib/map-tiles";

import { UNREPORTED_COLOR, missingLabel, toRegionStat, type RegionStat } from "./region-stat";
import { useIsDarkClass } from "./useIsDarkClass";

import type { Feature, GeoJsonObject } from "geojson";
import type { LegendItem } from "../dashboard/LegendCard";
import type { ChoroplethFeatureProperties, ChoroplethResponse } from "../../types/geo";

const DEFAULT_CENTER: [number, number] = [-2.5, 118];
const DEFAULT_ZOOM = 5;
const FALLBACK_COLOR = "#0f4c5c";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function tooltipHtml(region: RegionStat, isPublic: boolean): string {
  const value = !region.reported ? missingLabel(isPublic) : !isPublic && region.value !== null ? formatCurrency(region.value) : region.classLabel;
  const note = region.unpublished ? UNPUBLISHED_LABEL : region.reported ? "Klik untuk memilih wilayah" : "Tidak ada laporan pada periode ini";
  return `<div class="p-1.5">
    <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-700 font-['Outfit']">${escapeHtml(region.name)}</div>
    <div class="text-sm font-extrabold text-slate-900 font-['JetBrains_Mono'] mt-0.5">${escapeHtml(value)}</div>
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
  const tiles = getTileConfig(useIsDarkClass() ? "dark" : "light");
  const geoJsonRef = useRef<L.GeoJSON | null>(null);

  const styleFor = useCallback(
    (properties: ChoroplethFeatureProperties | undefined): L.PathOptions => {
      const classIndex = properties?.classIndex ?? null;
      const isSelected = selectedRegionName !== null && properties?.name === selectedRegionName;
      const inRange = legendHighlight ? legendHighlight.classIndex === classIndex : true;
      const fillColor =
        classIndex === null ? UNREPORTED_COLOR : legend.find((item) => item.classIndex === classIndex)?.color ?? legend[0]?.color ?? FALLBACK_COLOR;
      return {
        fillColor,
        color: isSelected ? "#0284c7" : classIndex === null ? "#94a3b8" : "#ffffff",
        weight: isSelected ? 3 : 0.8,
        // Dashed outline: regions without a report differ by more than colour.
        dashArray: classIndex === null && !isSelected ? "3 3" : undefined,
        fillOpacity: isSelected ? 0.85 : !inRange ? 0.15 : classIndex === null ? 0.45 : 0.75,
        opacity: 0.95
      };
    },
    [legend, legendHighlight, selectedRegionName]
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
  }, [styleFor, data]);

  const bindFeature = (feature: Feature, layer: L.Layer) => {
    const path = layer as L.Path;
    const properties = feature.properties as ChoroplethFeatureProperties;
    const region = toRegionStat(properties);
    path.on({
      mouseover: (event: LeafletMouseEvent) => {
        path.setStyle({ weight: 3, color: "#0284c7", fillOpacity: 0.85 });
        path
          .bindTooltip(tooltipHtml(region, latest.current.isPublic), {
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

  return (
    <MapContainer center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} className="h-full w-full" zoomControl={false}>
      <TileLayer key={tiles.url} attribution={tiles.attribution} url={tiles.url} />
      <GeoJSON
        key={layerKey}
        data={data as unknown as GeoJsonObject}
        attribution={BOUNDARY_ATTRIBUTION_HTML}
        style={(feature) => styleFor(feature?.properties as ChoroplethFeatureProperties | undefined)}
        onEachFeature={bindFeature}
        ref={(layer) => {
          geoJsonRef.current = layer as unknown as L.GeoJSON | null;
        }}
      />
      <FitBounds data={data} fitKey={fitKey} />
      <InvalidateOnResize data={data} />
    </MapContainer>
  );
}
