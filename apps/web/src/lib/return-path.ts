/** Where to go after signing in: a page of this app, never another site. */
export function safeReturnPath(next: string | null | undefined): string {
  if (!next?.startsWith("/") || !URL.canParse(next, window.location.origin)) return "/map";
  const url = new URL(next, window.location.origin);
  // "//host" is an address on another site to some readers and an empty page to others.
  if (url.origin !== window.location.origin || url.pathname.startsWith("//") || AUTH_PATHS.includes(url.pathname)) return "/map";
  return `${url.pathname}${url.search}`;
}

export const AUTH_PATHS = ["/login", "/forgot-password", "/reset-password", "/accept-invite"];

export function loginPath(location: { pathname: string; search: string }): string {
  const next = safeReturnPath(`${location.pathname}${location.search}`);
  return next === "/map" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}

/** The one-time secret in an e-mailed link. It sits after `#`, so servers never log it. */
export function linkToken(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, "")).get("token") || null;
}
