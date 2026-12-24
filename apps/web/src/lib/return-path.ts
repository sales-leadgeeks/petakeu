/** Where to go after signing in: a page of this app, never another site. */
export function safeReturnPath(next: string | null | undefined): string {
  if (!next?.startsWith("/") || !URL.canParse(next, window.location.origin)) return "/map";
  const url = new URL(next, window.location.origin);
  // "//host" is an address on another site to some readers and an empty page to others.
  if (url.origin !== window.location.origin || url.pathname.startsWith("//") || AUTH_PATHS.includes(url.pathname)) return "/map";
  return `${url.pathname}${url.search}`;
}

export const AUTH_PATHS = ["/login", "/login/sso", "/forgot-password", "/reset-password", "/accept-invite"];

export function loginPath(location: { pathname: string; search: string }): string {
  const next = safeReturnPath(`${location.pathname}${location.search}`);
  return next === "/map" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}

const SSO_RETURN_KEY = "petakeu.sso-next";

/** Keeps the page someone was going to while they are at the identity provider, in this tab only. */
export function rememberReturnPath(next: string | null): void {
  sessionStorage.setItem(SSO_RETURN_KEY, safeReturnPath(next));
}

export function takeReturnPath(): string {
  const next = sessionStorage.getItem(SSO_RETURN_KEY);
  sessionStorage.removeItem(SSO_RETURN_KEY);
  return safeReturnPath(next);
}

/** The one-time secret in an e-mailed link. It sits after `#`, so servers never log it. */
export function linkToken(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, "")).get("token") || null;
}
