export type TileTheme = "light" | "dark";

export interface TileConfig {
  url: string;
  attribution: string;
}

const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export const DEFAULT_LIGHT_TILES: TileConfig = {
  url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: OSM_ATTRIBUTION
};

export const DEFAULT_DARK_TILES: TileConfig = {
  url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
  attribution: `${OSM_ATTRIBUTION} &copy; <a href="https://carto.com/attributions">CARTO</a>`
};

function readEnv(name: string): string | undefined {
  const raw = (import.meta.env as Record<string, unknown>)[name];
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined;
}

/**
 * Base-map tiles for the current theme. Light reads `VITE_MAP_TILE_URL` /
 * `VITE_MAP_TILE_ATTRIBUTION` (default OpenStreetMap); dark reads
 * `VITE_MAP_TILE_URL_DARK` / `VITE_MAP_TILE_ATTRIBUTION_DARK` (default CARTO
 * `dark_all`). A custom URL without its attribution keeps the default credit.
 */
export function getTileConfig(theme: TileTheme): TileConfig {
  const fallback = theme === "dark" ? DEFAULT_DARK_TILES : DEFAULT_LIGHT_TILES;
  const suffix = theme === "dark" ? "_DARK" : "";
  return {
    url: readEnv(`VITE_MAP_TILE_URL${suffix}`) ?? fallback.url,
    attribution: readEnv(`VITE_MAP_TILE_ATTRIBUTION${suffix}`) ?? fallback.attribution
  };
}

/** Credit required by the licence of the region boundaries (apps/server/data/regions/README.md). */
export const BOUNDARY_ATTRIBUTION_HTML =
  'Batas wilayah: <a href="https://data.humdata.org/dataset/cod-ab-idn">BPS (2020) via OCHA/HDX</a>, <a href="https://creativecommons.org/licenses/by/3.0/igo/">CC BY 3.0 IGO</a>';
