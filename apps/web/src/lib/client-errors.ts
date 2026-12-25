import { buildUrl } from "../config/api";

/** What has been reported since the page was opened. A page that breaks with every frame says so once. */
const reported = new Set<string>();
const MAX_REPORTS = 10;
let watching = false;

/** No connection, no permission, cancelled: the page tells these itself, and nothing is broken. */
const EXPECTED = new Set(["ApiHttpError", "ApiTimeoutError", "SessionCheckError", "AbortError", "ChunkLoadError"]);
const isExpected = ({ name = "", message = "" }: { name?: string; message?: string }) => EXPECTED.has(name) || /failed to fetch|networkerror|load failed|dynamically imported module/i.test(message);

/** Tells the server about a mistake in the app, without who saw it. It takes out what looks personal before it writes anything down. */
export function reportError(error: unknown): void {
  if (!watching) return;
  const thrown = (typeof error === "object" && error !== null ? error : { message: String(error) }) as { name?: string; message?: string; stack?: string };
  const { message, stack } = thrown;
  if (isExpected(thrown) || !message || reported.has(message) || reported.size >= MAX_REPORTS) return;
  reported.add(message);
  // Past the API client: a report about it must not depend on it.
  fetch(buildUrl("/client-errors"), {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: message.slice(0, 5_000), stack: stack?.slice(0, 20_000), path: window.location.pathname, release: __RELEASE__ })
  }).catch(() => undefined);
}

export function watchErrors(): void {
  if (watching) return;
  watching = true;
  // Without `error` it comes from a script of someone else, such as a browser extension, and says nothing.
  window.addEventListener("error", (event) => event.error && reportError(event.error));
  window.addEventListener("unhandledrejection", (event) => reportError(event.reason));
}

/** Test helper. */
export function resetErrorReports(): void {
  reported.clear();
}
