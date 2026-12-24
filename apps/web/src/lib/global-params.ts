/** Query params that belong to the whole app (not a single page) and survive cross-page navigation. */
export const GLOBAL_PARAM_KEYS = ["period", "region", "jenis", "public", "scenario"] as const;

/**
 * Keep only the app-wide params of `search` (`period`, `region`, `jenis`, and `public`/`scenario`, which feed
 * `appConfig` on reload). Page-local filters such as `status`, `page` or `q` are dropped so they do not
 * leak onto the next page.
 */
export function pickGlobalParams(search: string): URLSearchParams {
  const source = new URLSearchParams(search);
  const picked = new URLSearchParams();
  for (const key of GLOBAL_PARAM_KEYS) {
    for (const value of source.getAll(key)) {
      picked.append(key, value);
    }
  }
  return picked;
}

/** `pickGlobalParams` as a `search` string ("" or "?a=b"). */
export function globalSearch(search: string): string {
  const next = pickGlobalParams(search).toString();
  return next ? `?${next}` : "";
}
