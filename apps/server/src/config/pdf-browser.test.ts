import { describe, expect, it } from 'vitest';

import { pdfBrowser } from './pdf-browser';

const url = 'ws://browser:3000/';

describe('pdfBrowser', () => {
  it('is off without an address and finds the web app by its own name', () => {
    expect(pdfBrowser({ PDF_BROWSER_URL: ' ' })).toBeNull();
    expect(pdfBrowser({ PDF_BROWSER_URL: url, PRINT_ORIGIN: 'http://petakeu-web:8081/x' })).toEqual({ url, origin: 'http://petakeu-web:8081' });
    expect(pdfBrowser({ PDF_BROWSER_URL: url, APP_PUBLIC_URL: 'https://petakeu.web' })?.origin).toBe('https://petakeu.web');
  });

  it.each(['http://web:8081', 'http://app', 'http://petakeu.dev'])('refuses %s, which Chromium would turn into HTTPS', (origin) => {
    expect(() => pdfBrowser({ PDF_BROWSER_URL: url, PRINT_ORIGIN: origin })).toThrow('HTTPS only');
  });
});
