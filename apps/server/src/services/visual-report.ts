import { chromium } from 'playwright-core';

import { pdfBrowser } from '../config/pdf-browser';

import { escapeHtml } from './mailer';
import { signPrintToken } from './report-content-service';

import type { Browser } from 'playwright-core';

const CONNECT_MS = 10_000;
const PAGE_MS = 45_000;
/** For everything together, so that a browser that hangs cannot hold up the queue. */
const TOTAL_MS = 90_000;
/** After a browser did not answer in time, others need not wait for it as well. */
const REST_MS = 5 * 60_000;
let restingUntil = 0;

export const isVisualReportConfigured = (): boolean => pdfBrowser() !== null;

const footerOf = (text: string) =>
  `<div style="width:100%;margin:0 14mm;font:7.5pt 'Liberation Sans',Arial,sans-serif;color:#4B5563;text-align:center">${text ? `<div>${escapeHtml(text)}</div>` : ''}Halaman <span class="pageNumber"></span> dari <span class="totalPages"></span></div>`;

/**
 * Opens the report on the print page of the web app and saves it as PDF. The
 * page gets a token for this one report, which works for two minutes, and
 * reaches nothing but the web app.
 */
async function print(browser: Browser, origin: string, reportId: string, footer: string): Promise<Buffer> {
  const context = await browser.newContext({ locale: 'id-ID', timezoneId: 'Asia/Jakarta', serviceWorkers: 'block', acceptDownloads: false });
  await context.route((url) => url.origin !== origin && !['data:', 'blob:'].includes(url.protocol), (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(PAGE_MS);
  // Behind the #, so that it is in no log of any server.
  const response = await page.goto(`${origin}/print/report#${signPrintToken(reportId)}`);
  if (!response?.ok()) throw new Error(`The print page answered ${response?.status() ?? 'nothing'}`);
  const state = await page.locator('[data-print-state="ready"], [data-print-state="failed"]').getAttribute('data-print-state');
  if (state !== 'ready') throw new Error('The print page could not show the report');
  return page.pdf({
    format: 'A4', printBackground: true, tagged: true, outline: true, margin: { top: '14mm', right: '14mm', bottom: '20mm', left: '14mm' },
    displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footerOf(footer),
  });
}

/** Playwright names the whole address in its errors, and those are logged. */
export function withoutToken(error: unknown): Error {
  const { message, stack } = error instanceof Error ? error : new Error(String(error));
  const clean = (text: string) => text.replace(/#[\w.-]+/g, '#…');
  return Object.assign(new Error(clean(message)), { stack: clean(stack ?? message) });
}

export async function renderVisualReport(reportId: string, footer: string): Promise<Buffer> {
  const config = pdfBrowser();
  if (!config) throw new Error('PDF_BROWSER_URL is not set');
  if (Date.now() < restingUntil) throw new Error('The browser did not answer a moment ago');
  const browser = await chromium.connect(config.url, { timeout: CONNECT_MS });
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        restingUntil = Date.now() + REST_MS;
        reject(new Error('The browser took too long'));
      }, TOTAL_MS);
    });
    return await Promise.race([print(browser, config.origin, reportId, footer), late]);
  } catch (error) {
    throw withoutToken(error);
  } finally {
    clearTimeout(timer);
    await browser.close().catch(() => undefined);
  }
}
