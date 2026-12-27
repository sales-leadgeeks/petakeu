# Changelog

## 1.0.0-rc.2 (27 December 2026)
The first version with a tag.

### Changed
- **The map page has a new look**: the total of the month on one large card with its two parts, the map sunk into its card, and legend and selected region together on a dark panel. On a phone the total now comes before the map. Navigation, top bar, menus and messages match it on every page. See [Design](DESIGN.md#10-surfaces-of-the-map-page-and-the-frame).
- **PostgreSQL 18 with PostGIS 3.6** instead of 16 with 3.4. It cannot open the files of the former version, and says so without touching them. A server that ran this stack before follows [Upgrading](upgrading.md#a-stack-with-postgresql-16) once. For development, `docker compose -f docker-compose.dev.yml down --volumes` makes room for a new database; it deletes the present one with its stored files.
- **Everything else on its newest stable version**: Node.js 26, Redis 8, Ubuntu 26.04 and Debian 13 in the images; pnpm 12, Vite 8, Vitest 5, ESLint 10 and TypeScript 6 for development. Node.js 24 still works, 22 no longer does. What waits, and for what, is in [ADR-004](adr/004-tech-stack-choices.md#status).
- `dotenv`, `ts-node`, `framer-motion` and two more packages are gone. Node.js itself, `tsx` and CSS do their work. The metrics come from `@prometheus-io/client`, as `prom-client` is called since Prometheus took it over.

### Fixed
- Buttons can be pressed by voice with the words that are on them: the navigation, the account menu, "Buat Laporan", and those of an alert.

## 1.0.0-rc.1 (25 December 2026)
Never got a tag. All of it is in 1.0.0-rc.2.

### Added
- **Accounts**: sign-in, invitations, password reset, sessions per device, and user administration (`/admin/users`). The first administrator comes from the `create-admin` command.
- **Single sign-on** with the agency's identity provider (OpenID Connect), with roles and regions from its claims. See [Single sign-on](single-sign-on.md).
- **Two-factor sign-in** with an authenticator app and recovery codes, compulsory for administrators with `REQUIRE_ADMIN_TWO_FACTOR=true`.
- **Official regions**: 38 provinces and 514 kabupaten/kota with BPS codes and real boundaries.
- **Aturan bagi hasil** (`/admin/fiscal-rules`): the provincial share by revenue type, place and months, with an impact preview.
- **Revenue types**: Setoran, PBB-P2, BPHTB, PKB and BBNKB in imports, targets, filters, analytics and exports.
- **Peringatan Fiskal** (`/alerts`): an inbox for fiscal alerts, to read, assign, follow up with a note and open again. Alerts close by themselves when a corrected upload removes the cause.
- **Scheduled reports** (tab "Jadwal" in reports): weekly or monthly, in WIB, WITA or WIT, sent to up to 20 addresses.
- **Messages**: a bell for everyone who is signed in, and a choice per kind of message between the app, e-mail or both. See [Notifications](notifications.md).
- **Pekerjaan Gagal** (`/admin/failed-work`): administrators see uploads, reports and mails that broke because of the system, with the cause, and try them again.
- **Saved views** can be renamed, given new filters and shared with the team. A shared view is hidden from people who may not see the regions it names.
- **Report templates** now decide what reports contain: sections, order, titles, free text, logo, letterhead, signature and annexes, for PDF, Excel and schedules. The editor sorts by mouse, finger or keyboard and shows the result as it will be printed.
- **PDF reports with map and charts**, drawn by a browser in a container of its own. See [ADR-014](adr/014-reports-drawn-by-a-browser.md).
- **Drill-down on the map** from provinces to their kabupaten/kota, with the place, the view and the comparison in the address.
- **Comparisons** with last year, last month or the last quarter on map and analytics. When both sides do not cover the same regions, months and revenue types, the page says so instead of showing a percentage. Growth in rankings follows the same rule.
- **Nilai tidak biasa**: amounts far from what a region usually reports, explained in a sentence.
- **Proyeksi akhir tahun**: expected achievement per region with its range and the error the method made in earlier years. See [ADR-015](adr/015-explainable-analysis.md).
- **Executive dashboard**: analytics now covers January to the chosen month, with scorecards, a running total against target, coverage per province, and totals and status in the reporting matrix.
- **Bantuan** (`/bantuan`): guides in Indonesian for viewers, operators and administrators, a list of terms, explanations beside the figures, and three first steps for each role. The guides are in [`apps/web/src/help`](../apps/web/src/help).
- **Installable app** that opens without a connection and shows the last figures seen, with their date. They are removed on signing out. See [ADR-016](adr/016-reading-without-a-connection.md).
- **Integrasi** (`/admin/integrations`): keys with which other systems read published figures, and signed calls to them when new figures are published. See [Integration API](integration-api.md).
- **Production stack** in `docker-compose.prod.yml` with HTTPS, separate processes for requests and work, private networks, secrets in files, and nightly encrypted backups. `scripts/deploy.sh` brings a server to a version and back. See the [deployment guide](deployment-guide.md).
- **Monitoring** as an option of the production stack: dashboard, alerts by e-mail with [runbooks](runbooks/README.md), searchable logs and traces. Pages that break in a browser say so, keep the rest of the app, and are reported without personal data. See [Errors, logs and monitoring](error-handling-observability.md).
- **Approval**: whoever approves an upload now sees its sums, every row and the warnings that were agreed to, and can download the file as it was sent. So can the uploader, under "Riwayat". People with a limit on regions get only files of their own, because a file may hold other regions.
- **Laptops and phones**: "Aksi" on the approval page and the comparison in the ranking no longer hide behind the edge of their table.
- **Backups and restores**, after a review that broke them in every way it could think of: a backup counts only when all its steps worked and the dump was read to its end; a backup disk that is not mounted is noticed; one that was cut off no longer holds up the next. A restore reads and compares everything while people go on working, takes the backup it showed even after backing up the present state, and starts Petakeu again with the data it had when a step fails. Administrators get a message on the day backups stop.
- **Deployment**: settings are read from `.env` everywhere, `COMPOSE_FILE` there may name a file with changes of your own, the way back leads to the version that ran, and a broken backup container no longer keeps a new version from starting.
- **Security**, after a review against OWASP ASVS level 2: visitors cannot fill the audit trail, and nobody can keep an entry out of it; a workbook made for it can no longer stop the worker; the server connects to its database with a role that can only read and write rows; administrators hear when one of them is changed; browsers keep accounts and files on no disk. See [Security](security.md#what-was-looked-at-and-what-is-left).
- Workbooks with charts, or with comments that another program than Excel wrote, were refused as damaged.
- A very large workbook could end the worker, the API and even the database. A file may now hold 35,000 figures, which is more than a year of all 514 kabupaten/kota with five types, and one of that size needs a fraction of the memory it did.
- The figures of an upload from before the approval workflow stay visible to the public when it is submitted after all.
- Demo data is marked in the answers for other systems too. A crafted error report from a browser can no longer keep the server busy.
- **Mail**: with an account at the mail server, messages and alerts are only sent over an encrypted connection. Without one, alerts now also go through a relay that has no encryption, as other messages did already.
- **Outages**: the server and the workers no longer end when the database drops their connections, and a Redis that is silent costs a request half a second at most, once in five seconds.
- **Top bar**: nothing is squeezed or cut off any more on laptops and tablets.
- **Demo data**: `pnpm --filter @petakeu/server demo-data` fills an empty database with invented figures for all regions and 24 months, in half a minute. Every page and report then says that they are invented. It refuses production and databases with real figures.
- **Upload review**: leave rows out, choose the type, remember corrected names, approve repeated warnings once.

### Security
- Accounts limited to some regions learn nothing about others from upload findings, approvals, fiscal rules or the time of the last change.
- Requests are limited per visitor and account, uploaded workbooks are checked for what they unpack to, `/metrics` needs a token, and the public health answers no longer describe the server. See [Security](security.md).
- The web container is now Caddy. It serves the app and passes `/api` on, obtains certificates itself, and sends a content policy without inline scripts. Fonts come from the app itself.
- Nobody can change or remove entries of the audit trail and of the approval and lock history, not even with direct access as the application. `AUDIT_RETENTION_DAYS` removes old ones.
- **Before upgrading:** the production stack is new. [Upgrading](upgrading.md) leads through it: passwords are in `secrets/`, stored files in another volume, and people get accounts. With a load balancer in front, name it in `TRUSTED_PROXIES`; the API port is no longer published.

### Fixed
- The ranking by monthly average broke the analysis page. Its title and filters now stay in place when a choice has no figures.
- "Lihat detail" beside the state of the system shows each part and what it means when one is away. It used to lead to the about page.
- The audit trail finds events by a part of their name, has one entry for a sign-in, and shows all its columns on a laptop.
- Links to invitations and passwords that a mail program has cut short say what to do. The about page is written for people who read the map.
- Pages scroll with the mouse wheel and by touch. The frame around them used to cut them off. The map leaves the wheel and one finger to the page; with Ctrl or two fingers it zooms.

### Changed
- **Approval needs a second person**: whoever uploaded or saved a file cannot approve it, unless there is no other administrator who could. `APPROVAL_BY_SECOND_PERSON=false` keeps the former way.
- **Single sign-on**: people who have come through the provider can no longer use a password beside it, and people without a mapped role, also those who were let in before, are refused. `OIDC_ALLOW_PASSWORDS=true` and `OIDC_DEFAULT_ROLE=viewer` keep the former way. Check the mapping before updating.
- **Updating a server that was installed from an earlier commit**: check out the new version and run `scripts/setup-production.sh` once before `scripts/deploy.sh`, because the former script does not make the new secret. A database outside this stack that is reached with `PGSSLMODE=require` now has its certificate checked.
- New servers ask administrators for an authenticator app. Passwords such as "Jakarta12345!" are refused.
- The page `/api/docs` of development servers is gone: it described 12 of 127 routes. The [Integration API](integration-api.md) has a complete document.
- Only administrators set targets by hand, through the API as well: those are public without approval.
- API: the map answer never contains boundaries, which `GET /api/geo/boundaries` has; unknown revenue types are refused; visitors get no `score` in the league.
- **Faster** with five years of figures and 50 people at once on two processors: rankings and the reporting matrix answer 95% of the time within 200 ms, the overview within half a second instead of six. The app itself is a fifth smaller and shows after 1.8 seconds on a slow phone connection. See [Performance](performance.md).
- API: `reportingMatrix` is no longer part of the analytics overview, of which it was four fifths. `kpis` counts the missing reports, and `GET /api/analytics/reporting-matrix` has every region and month.
- Dark mode covers every page. Admin tables fit a phone, and every page is checked for accessibility in both themes.
- The map takes the full width, with legend and region details beside it instead of on top of it, zoom buttons, hatching for regions without a report and colours of its own in dark mode. A reported Rp 0 has its own entry in the legend. Boundaries are loaded once instead of with every month.
- API: `yoyComparison` of the analytics overview is now `comparison`, `kpis.outlierRegions` is `anomalies`; growth by month and per province is `null` when different regions reported. `crossProvinceComparison[].growthPercentage` is now a whole `comparison`. `GET /api/report-templates` lists names only.
- The map uses one colour from light to dark instead of five unrelated ones, so that more and less can be told apart, also by colour-blind readers and in print.
- **Before upgrading:** mail now needs only `SMTP_*` and `EMAIL_FROM`. The variables `REPORT_EMAIL_*`, `REPORT_SCHEDULE_*_CRON`, `REPORT_SCHEDULE_REGION_IDS`, `APPROVAL_*`, `EMAIL_TO`, `EMAIL_TEMPLATE`, `WHATSAPP_*` and `STORAGE_PUBLIC_ENDPOINT` do nothing any more. Create the former schedules again in the app, and name the domains they are sent to in `REPORT_SCHEDULE_RECIPIENT_DOMAINS`.
- Report files are downloaded through the app, by their owner or an administrator only, and are kept for 30 days instead of one. Links to the storage no longer exist.
- API: `downloadUrl` of reports is replaced by `fileAvailable` and `GET /api/reports/:id/file`; `/api/defisitwatch/alerts` by `/api/alerts`.
- **Breaking:** tokens from other issuers are no longer accepted, the server does not start without `AUTH_SECRET`, and `AUTH_DISABLED=true` is refused in production. See [ADR-013](adr/013-own-accounts-and-sessions.md).
- Visitors without an account can open `/map` and `/about`; everything else asks them to sign in.
- Accounts limited to some regions now see only those everywhere: map, analytics, alerts, targets and reports, with totals and ranks computed over them.
- Approvals, uploads, notes and the audit trail show names instead of ids. "Cakupan Wilayah" is now part of "Pengguna".
- Every page, report and export reads the same figures. Regions without a report show "Belum lapor" instead of Rp 0 and are not ranked.
- Visitors see only published data. Signed-in users see all confirmed data, marked "Belum dipublikasikan".
- Imports read headings of up to three lines, year columns, stacked tables, sections per type and more unit spellings. Every figure in the file is imported or named in a warning, and the file's own totals are checked. A warning is approved by itself, never together with ones nobody saw. A saved file can be uploaded again.
- The upload template is an Excel file. Old `.xls` files are rejected with instructions.
- API: `cut15Amount` is now `shareAmount`; `normalizedValue` and `sparkline` are gone from the choropleth; metrics that cannot be computed are `null`. See [ADR-012](adr/012-fiscal-rules-and-one-revenue-model.md).

### Fixed
- Locking a month no longer stops reports about it.
- E-mails and reports survive a restart in the middle of the work. Nothing is sent twice by itself: a mail that may have arrived waits for an administrator.
- A fiscal rule entered by mistake no longer returns when its correction ends.
- Publishing an upload keeps its figures public even while a correction is being saved, and respects locks on every month in the file.
- For operators limited to some regions, the rows of a file about other regions are left out by themselves, so a file for the whole province works for each kabupaten/kota.

## 2026-08-12
### Added
- **Analytics & Insights**: Added the `/api/analytics/overview` and `/api/analytics/targets` APIs plus the React analytics dashboard for KPI, monthly trend, target-versus-actual, YoY, province comparison, and reporting-matrix views.
- **Governance Workflow**: Added revenue-target persistence, upload approval transitions (`draft` → `under_review` → `approved` → `published`), append-only workflow events, and fiscal-period lock history through migrations 005–006.
- **Observability Assets**: Added request correlation context, structured telemetry, Prometheus alert rules, and an importable Grafana dashboard.

### Changed
- **Authorization**: Extended JWT authorization to the `public` → `viewer` → `operator` → `admin` hierarchy and applied role checks to analytics, uploads, reports, approvals, and period-lock operations.
- **Data Integrity**: Locked fiscal periods now reject payment, report, target, and approval writes at both the service and database-trigger layers.
- **Documentation**: Synchronized API paths, migration status, data-model references, roadmap status, and observability runbooks with the current implementation.

### Verification
- `pnpm typecheck`, `pnpm test`, and `pnpm build` pass for the current implementation slice.

## 2026-08-09
### Redesigned & Enhanced
- **Donezo Light Layout Redesign**: Transformed full web app UI (`AppLayout.tsx`, `Sidebar.tsx`, `Topbar.tsx`, `global.css`) to match the Donezo light design system with off-white canvas (`#f3f4f6`), rounded cards (`rounded-[24px] bg-white border border-slate-100 shadow-xs`), forest green primary accents (`#044e3a`), and emerald highlights (`#10b981`).
- **Domain Navigation & Header Controls**: Replaced generic task-manager placeholders with authentic Petakeu domain controls:
  - **Sidebar**: Organized into `MODUL ANALISIS` (`Peta Heatmap`, `Ringkasan Laporan`) & `PENGOLAHAN DATA` (`Unggah Data Excel`, `Tentang Petakeu`), featuring a PostGIS spatial verification badge widget.
  - **Topbar**: Regional Search (`Cari Wilayah / Provinsi / Kab / Kota...` with `⌘K`), Period selector (`2024-Q3`), `PostGIS Connected` telemetry badge, and `Analis Eksekutif (BPKAD / Kemendagri)` user chip.
- **Petakeu Executive Dashboard (`MapPage.tsx`)**:
  - Financial KPI Stat Quartet: `Total Realisasi Nominal` (Rp 16.840 M / +5.2% YoY), `Setoran Bersih (85%)` (Rp 14.314 M), `Potongan Wajib (15%)` (Rp 2.526 M), and `Total Wilayah Spasial` (38 Provinsi / 514 Kab/Kota).
  - Centerpiece Map: Interactive Leaflet MultiPolygon Choropleth Map with quantile color scale, hover tooltips showing 15% cut details, quick region filter pills, floating InfoCard HUD, and floating LegendCard HUD.
  - Petakeu Domain Widgets: `Peringkat Realisasi Penerimaan (FiscalView)` ranking table, `Status DefisitWatch (Indeks Risiko Fiskal)` early warning watchlist, `Capaian Realisasi YTD` semi-circular target gauge chart, `RankFin Liga Kinerja Finansial` gamification leaderboard, and `Infrastruktur Telemetri` card (PostGIS 24ms, Redis 99.4% cache hit rate, materialized view refresh button).
- **Sub-pages Styling**: Re-themed `ReportsPage.tsx`, `UploadPage.tsx`, `AboutPage.tsx`, `InfoCard.tsx`, and `LegendCard.tsx` to match the clean white-card Donezo layout.

### Fixed
- **Pino Logger Transport (`@petakeu/server`)**: Added `pino-pretty` to `devDependencies` in `apps/server/package.json` and added safe transport resolution fallback in `apps/server/src/utils/logger.ts` to prevent runtime logger crashes.
- **OpenTelemetry Auto-Instrumentation (`@petakeu/server`)**: Disabled `@opentelemetry/instrumentation-ioredis` in `tracing.ts` and added `ioredis` dependency to eliminate missing internal module errors on server startup.

## 2026-08-03
### Added
- **Full Cyber-GIS Viewport Canvas**: Restructured main layout (`AppLayout.tsx`) to 100% viewport height and width (`h-dvh w-screen`), eliminating the cramped right column for a command-center GIS experience.
- **Floating Executive Glassmorphic HUDs**: Refactored `InfoCard.tsx` and `LegendCard.tsx` into floating HUD panels over the Leaflet map with `backdrop-blur-2xl`, collapse/expand controls, and JetBrains Mono financial currency formatting.
- **Design System & Typography Upgrade**: Integrated Google Fonts (`Outfit`, `Space Grotesk`, `Plus Jakarta Sans`, `JetBrains Mono`) and customized dark mode CSS design tokens (`global.css`).
- **Tailwind CSS v4 Integration**: Upgraded global CSS entry point to `@import "tailwindcss";` for full PostCSS compilation under Tailwind CSS v4.
- **Playwright E2E Visual Test Suite**: Created 14 automated Playwright E2E integration tests in `apps/web/e2e/` capturing visual screenshots across all core views and mobile responsiveness.
- Integrasi database nyata: semua service dimigrasi dari in-memory `Map` ke PostgreSQL; `getPgPool()` digunakan di semua service.
- Migration runner (`src/db/migrate.ts`): migrasi `001_init.sql` dan `002_uploads_reports.sql` berjalan otomatis saat startup.
- Tabel `uploads` dan `report_jobs` di database (`migrations/002_uploads_reports.sql`).
- MinIO/S3 storage client (`src/db/minio.ts`, `src/services/storage-service.ts`) menggunakan `@aws-sdk/client-s3` dengan `forcePathStyle` untuk kompatibilitas MinIO.
- BullMQ background job workers (`src/jobs/upload-worker.ts`, `src/jobs/report-worker.ts`) — Redis-backed, 3 retries dengan exponential backoff, bertahan saat restart.
- Worker upload: parse XLSX → validasi → resolve `kode_bps` ke `region_id` → bulk UPSERT ke tabel `payments` → refresh materialized view.
- Worker laporan: query `mv_payments_with_cut` → generate PDF real (pdfkit) atau Excel real (exceljs) → upload ke MinIO → presigned URL 24 jam.
- Cron refresh materialized view setiap 15 menit (`src/jobs/mv-refresh-cron.ts`, node-cron).
- Auth middleware JWT Bearer (`src/middleware/auth.ts`): verifikasi token, `AUTH_DISABLED=true` untuk bypass development.
- Backend FiscalView: endpoint `GET /rank` dan `GET /surplus-defisit` (`src/services/fiscal-service.ts`).
- Backend RankFin: endpoint `GET /rankfin/league` dengan scoring 3 bulan + tier gold/silver/bronze + badges (`src/services/rankfin-service.ts`).
- Backend DefisitWatch: endpoint `GET /defisitwatch/watchlist` dan `GET /defisitwatch/daerah/:id/penjelasan` dengan skor IRF (`src/services/defisitwatch-service.ts`).
- Seed data wilayah Indonesia (`scripts/seed-regions.ts`): 34 provinsi + 58 kabupaten/kota dengan kode BPS resmi dan geometri PostGIS MultiPolygon.
- Geometri lengkap untuk seluruh kabupaten/kota Sulawesi Selatan (24 wilayah termasuk Kota Makassar kode 7371).
- Script `pnpm seed:regions` untuk inisialisasi data wilayah.
- Graceful shutdown dengan penutupan worker BullMQ dan koneksi DB/Redis.
- ADR 011: mendokumentasikan keputusan arsitektur storage, job queue, dan report generation.

### Changed
- `src/services/region-service.ts`: ditulis ulang menggunakan query PostgreSQL.
- `src/services/geo-service.ts`: ditulis ulang menggunakan `ST_AsGeoJSON(r.geom)` dan `ST_Centroid(r.geom)` dari PostGIS.
- `src/services/upload-service.ts`: ditulis ulang — file disimpan ke MinIO, record ke DB, job dikirim ke BullMQ.
- `src/services/report-service.ts`: ditulis ulang — job ke DB + BullMQ; fake URL dihapus.
- `src/index.ts`: startup sequence diperbarui — migrations → storage → workers → cron → HTTP server.
- `src/config/env.ts`: ditambah konfigurasi `AUTH_DISABLED`, `STORAGE_REPORTS_BUCKET`.
- `src/routes/v1/index.ts`: mendaftarkan router fiscal, rankfin, defisitwatch.
- Semua route di `v1/` ditambah middleware `requireAuth`.
- `src/types/region.ts`: `RegionLevel` diperluas ke `district` dan `village`.
- ADR 007 dan ADR 008: status diubah dari `Proposed` ke `Accepted`.

### Fixed
- Upload pipeline tidak pernah menyimpan data ke tabel `payments` — kini diperbaiki di worker.
- `listReports()` dan `listUploads()` dipanggil tanpa `await` di controller — diperbaiki.
- Materialized view `mv_payments_with_cut` tidak pernah di-refresh — kini di-refresh setelah setiap upload dan via cron setiap 15 menit.
- FiscalView, RankFin, DefisitWatch: endpoint tidak ada di backend — kini tersedia.
- GeoJSON namespace error di `src/types/geo.ts` — diperbaiki dengan import eksplisit dari package `geojson`.
- Hanya 5 mock region (dan Makassar tanpa geometry) — kini 92+ wilayah dengan geometri PostGIS nyata.

## 2025-10-16
### Added
- MSW service worker tersedia di `apps/web/public/mockServiceWorker.js` dan bootstrap `main.tsx` di-update agar selalu memuatnya.
- Mock API kini mendukung skenario `normal`, `spike`, dan `missing-geometry`, termasuk mode publik via `?public=1` dan header `x-scenario`.
- Dataset mock diperluas dengan kota Jakarta, Bandung, Semarang, Surabaya, Denpasar, Makassar (tanpa geometry) lengkap dengan tren 12 bulan.
- Penanganan warning bagi wilayah tanpa boundary, info klasifikasi kuantil, serta parameter `scenario`/`public` otomatis diteruskan ke setiap request.
- Panel detail mendukung mode publik (tanpa angka), menampilkan tabel bulanan dinamis, dan memblokir unduh laporan saat public.
- Admin dashboard menyediakan drag & drop upload dengan progress, detail error baris, tabel job laporan dengan kolom kadaluarsa, serta regenerasi report.
- `docs/frontend-checklist.md` ditambahkan untuk QA React + Leaflet.

### Changed
- `apps/web/package.json` menurunkan `react-leaflet` ke versi 4.2.1 demi kompatibilitas React 18.
- API client dan hooks diperbarui agar aware dengan scenario/public, termasuk fallback public summary.
- Legend & MapView disesuaikan agar menampilkan class label saat publik dan mengecualikan features tanpa geometry.
- README menambahkan instruksi penggunaan parameter skenario dan mode publik pada MSW.

### Fixed
- Error registrasi MSW karena MIME `text/html` dihindari dengan menyajikan worker dari folder `public`.
- Laporan presigned URL mensimulasikan kadaluarsa (30 detik) serta memunculkan status “Kadaluarsa”.
- Upload duplikat mendeteksi berdasarkan hash SHA-256 dan respon 409; file error memunculkan detail baris/kolom.
