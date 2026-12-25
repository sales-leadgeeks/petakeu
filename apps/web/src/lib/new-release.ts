const LAST_RELOAD = "petakeu-reloaded";

/** The main script a page asks for. Its name changes with every release. */
const mainScript = (html: string): string | undefined => /\/assets\/index-[\w-]+\.js/.exec(html)?.[0];

/**
 * A part of the app did not arrive. After a new release its file is gone, and
 * starting again helps. On a bad connection it would only throw away what is on
 * the screen; the part then says for itself that it is missing.
 */
export async function reloadAfterRelease(ownScript = mainScript(document.documentElement.outerHTML), reload = () => window.location.reload()): Promise<void> {
  const current = await fetch("/", { cache: "no-store" }).then((response) => (response.ok ? response.text() : ""), () => "");
  const served = mainScript(current);
  if (!served || !ownScript || served === ownScript) return;
  // Not again and again, whatever is wrong.
  if (Date.now() - Number(window.sessionStorage.getItem(LAST_RELOAD)) < 60_000) return;
  window.sessionStorage.setItem(LAST_RELOAD, String(Date.now()));
  reload();
}
