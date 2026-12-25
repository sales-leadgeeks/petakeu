import { useMemo } from "react";

import { parseComparisonMode } from "../lib/comparison";
import { useUrlFilters, type UrlFilterSpec } from "../lib/url-filters";

import type { ComparisonMode } from "../types/comparison";

interface MapUrl extends Record<string, string | number> {
  level: 1 | 2;
  parent: string;
  view: "peta" | "tabel";
  cmp: ComparisonMode;
  region: string;
}

const SPEC: UrlFilterSpec<MapUrl> = {
  level: { default: 2, parse: (raw) => (raw === "1" ? 1 : raw === "2" ? 2 : null) },
  // Ids are UUIDs; the example data has short ones.
  parent: { default: "", parse: (raw) => (/^[0-9A-Za-z][0-9A-Za-z_-]{0,63}$/.test(raw) ? raw : null) },
  view: { default: "peta", parse: (raw) => (raw === "tabel" ? "tabel" : raw === "peta" ? "peta" : null) },
  cmp: { default: "yoy", parse: parseComparisonMode },
  region: { default: "" }
};

/** What the map shows, in the URL: provinces or kabupaten/kota, one province only, map or table, and what to compare with. */
export function useMapView() {
  const [url, setUrl] = useUrlFilters(SPEC);
  return useMemo(
    () => ({
      // Inside a province there are only its kabupaten/kota.
      level: url.parent ? (2 as const) : url.level,
      parent: url.parent || undefined,
      view: url.view,
      comparison: url.cmp,
      showLevel: (level: 1 | 2) => setUrl({ level, parent: "", region: "" }),
      openProvince: (parent: string) => setUrl({ parent, level: 2, region: "" }),
      setView: (view: MapUrl["view"]) => setUrl({ view }),
      setComparison: (cmp: ComparisonMode) => setUrl({ cmp })
    }),
    [url, setUrl]
  );
}
export type MapViewState = ReturnType<typeof useMapView>;
