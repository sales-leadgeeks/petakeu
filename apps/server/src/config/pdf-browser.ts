/** Chromium knows these as top-level domains that are HTTPS only, also as the name of a container. */
const HTTPS_ONLY_NAMES = ['app', 'dev', 'page', 'web'];

/**
 * `PDF_BROWSER_URL`: a Playwright server with Chromium, which draws the PDF
 * reports. Unset: PDFs have tables and text only. `PRINT_ORIGIN`: where that
 * browser finds the web app; by default its public address.
 */
export function pdfBrowser(env: NodeJS.ProcessEnv = process.env): { url: string; origin: string } | null {
  const url = env.PDF_BROWSER_URL?.trim();
  if (!url) return null;
  if (!/^wss?:$/.test(new URL(url).protocol)) throw new Error('PDF_BROWSER_URL must start with ws:// or wss://');
  const { origin, protocol, hostname } = new URL(env.PRINT_ORIGIN?.trim() || env.APP_PUBLIC_URL || 'http://localhost:5173');
  if (protocol === 'http:' && HTTPS_ONLY_NAMES.includes(hostname.split('.').at(-1)!)) throw new Error(`PRINT_ORIGIN: Chromium opens "${hostname}" over HTTPS only; give the web server another name`);
  return { url, origin };
}
