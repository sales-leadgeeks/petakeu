# ADR-014: PDF Reports Drawn by a Browser

## Status
Accepted (2026-12-25)

## Context
PDF reports had tables only. An earlier attempt to draw maps opened an address taken from the request in a browser on the
server, which let anyone make the server visit any page. It was never connected to the queue, and was removed.
Agencies need the report on their own paper: letterhead, order of the sections, signature, annexes.

## Decision
1. **One layout** (`reports/report-layout.ts`) says what a report contains, from a template or from the kind of report. The
   visual PDF, the plain PDF and Excel all follow it. The web app has the same rules for its preview; a list of cases
   (`report-layout-cases.json`) is tested on both sides, so they cannot drift apart.
2. **The web app draws it**, at `/print/report`, with the same component that shows the preview of a template. Map and charts
   are vectors.
3. **A Chromium in a container of its own** (`browser`) opens that page and saves it as PDF. It holds no secret, runs without
   rights on a read-only disk, and its network leads to nothing but the web app and the API.
4. **The page gets a token** for one report. It is signed, works for two minutes and only while that report is being made, opens
   nothing else, and stands behind `#`, so that it is in no log. No address comes from a request.
5. **When the browser fails**, the plain PDF (pdfkit) takes its place at once, with a line that says so. Without
   `PDF_BROWSER_URL` every PDF is a plain one.

## Consequences
- The browser must reach the web app by a name that is no top-level domain. Chromium opens `http://web`, `http://app`, `http://dev`
  and `http://page` over HTTPS only, so Compose calls the web container `petakeu-web` on that network, and the server refuses such names.
- The browser process opens a page of its own every 30 seconds and ends itself when Chromium does not answer twice.
- The version of Playwright in the image must be the one in `apps/server/package.json`; the two do not understand each other
  otherwise, and reports fall back to the plain PDF. The metric `petakeu_reports_drawn_total{outcome="plain"}` shows it.
- The browser needs about 150 MB of memory at rest and up to 1 GB while drawing two years of the whole country.
- Excel cannot show the map.
