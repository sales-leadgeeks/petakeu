import type { SavedView, SavedViewPage } from "../types/saved-view";

export const SAVED_VIEW_NAME_MAX_LENGTH = 80;

/** URL keys each page restores; mirrors the server whitelist in `validators/saved-view.ts`. */
export const SAVED_VIEW_PARAM_KEYS: Record<SavedViewPage, readonly string[]> = {
  map: ["period", "region", "jenis", "level", "parent", "view", "cmp"],
  analytics: ["period", "from", "to", "prov", "rank", "basis", "jenis", "cmp"]
};

export const SAVED_VIEW_PATHS: Record<SavedViewPage, string> = {
  map: "/map",
  analytics: "/analytics"
};

export const SAVED_VIEW_PAGE_LABELS: Record<SavedViewPage, string> = {
  map: "Peta",
  analytics: "Analitik"
};

/** Keep only the page's whitelisted keys from the current query string. */
export function pickSavedViewParams(page: SavedViewPage, search: string | URLSearchParams): Record<string, string> {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const picked: Record<string, string> = {};
  for (const key of SAVED_VIEW_PARAM_KEYS[page]) {
    const value = params.get(key);
    if (value !== null) picked[key] = value;
  }
  return picked;
}

/** The URL a saved view navigates to (only whitelisted keys, in whitelist order). */
export function savedViewHref(view: Pick<SavedView, "page" | "params">): string {
  const query = new URLSearchParams();
  for (const key of SAVED_VIEW_PARAM_KEYS[view.page]) {
    const value = view.params[key];
    if (typeof value === "string") query.set(key, value);
  }
  const search = query.toString();
  return search ? `${SAVED_VIEW_PATHS[view.page]}?${search}` : SAVED_VIEW_PATHS[view.page];
}
