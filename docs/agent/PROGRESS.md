# Progress — Petakeu to production-ready

Tracker for [MISSION.md](MISSION.md). Read this first on every run, then take the first unfinished item in phase order.

Statuses: `todo`, `doing`, `done`, `blocked`. "Evidence" is the command that was run and what it printed.

## Baseline (measured 2026-12-24 at `63b76c5`)

| Check | Result |
|---|---|
| `pnpm lint`, `pnpm typecheck` | pass |
| `pnpm test` | server 379 passed, 1 failed, 4 skipped. The failure is `src/routes/v1/audit.test.ts` ("stops iterating … when a paused client aborts"), which depends on timing and fails when suites share the CPU |
| `pnpm audit --prod` | 2 critical, 22 high, 30 moderate, 4 low |
| GitHub Actions on `main` | no workflow run has ever been recorded for this repository |


## Phase 0: trustworthy pipeline

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 0.1 | CI green | done | `01f60de`, `7fee094`, `92ab7ae` | [Run 51663918972](https://github.com/sales-leadgeeks/petakeu/actions/runs/51663918972): all six jobs green, 0 skipped browser tests. A later flaky alert test was a mock bug, fixed in `92ab7ae` |
| 0.2 | Object storage | done | `734db78` | `pnpm test:integration` passes against Silo pinned by digest: bucket creation, upload and presigned download |
| 0.3 | Dependencies | done | `08b79a8` | `pnpm audit --prod`: 0 advisories at any severity (was 2 critical, 22 high) |
| 0.4 | Full-stack E2E | done | `c052caa` | `pnpm test:fullstack`: 1 passed (15.8 s) from messy workbook to published figures, Excel and PDF, no mocks. CI job `fullstack-journey` |
| 0.5 | Integration suite passes | done | `75b804b` | `pnpm test:integration`: 12 passed, 0 skipped, including the report Excel export pipeline |

## Phase 1: correct data

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 1.1 | Real regions | done | `58dde71`, `49cb475` | `regions.integration.test.ts`: 38 + 514 rows, valid geometry, no overlap above 1%, 10 landmarks in the right kabupaten/kota; upgrade from migration 019 keeps all 57 payments on their region. Median overlap with the official June 2026 boundaries: 0.95. 26 Papua codes await an official check (see below) |
| 1.2 | One definition of amounts (F8) | done | `82d4c94`, `83974be` | `revenue-consistency.integration.test.ts`: choropleth, `/rank`, overview, matrix, region summary, Excel and PDF totals equal to the sen for three filters, with amounts that floating point cannot add |
| 1.3 | Fiscal rules engine | done | `61e03f0`, `1e3d3cc`, `a1b39bf`, `555a5a2`, `c7935b9` | Integration tests: 15% default, versioning, specificity, overlap rejected (409), temporary rule returns to the interrupted one, a wrong rule can be replaced in its first month and does not come back, the preview names the rule that resumes. `pnpm test:fullstack`: an admin sets PKB to 30% on `/admin/fiscal-rules` and the map shows Rp 150 jt of Rp 500 jt |
| 1.4 | Revenue types | done | `82d4c94`, `cc83cd8`, `1e3d3cc` | Five types in import, keys, targets, filters, analytics and exports; the old template still imports (`upload-layout.test.ts`); the type filter follows from map to analytics and reports (`e2e/revenue-model.spec.ts`) |
| 1.5 | Missing data | done | `82d4c94`, `1e3d3cc` | Unreported regions are `null`, unranked and unscored; a reported 0 stays a 0. Tested on every surface in `revenue-consistency` and in `e2e/revenue-model.spec.ts` |
| 1.6 | Import fidelity | done | `cc83cd8`, `83974be`, `a1b39bf`, `c449492` | Four reviews with messy files. `upload-workbooks.integration.test.ts` builds five workbooks as agencies make them and compares every figure; ten more were read 100% right during review. 234 unit tests over headings, units, sections, totals, pages, letterheads, yearly targets and repeated sheets. Whatever is not imported is named; totals in the file are compared. Own export imports back with 0 differences. 24,672 rows staged in 5 s |
| 1.7 | Publishing visibility (F7) | done | `82d4c94`, `83974be`, `1e3d3cc`, `a1b39bf`, `555a5a2` | Integration: nothing is public before `published`, targets included; a correction keeps the last published figure visible, also when it is saved in the middle of a publication; a lock on any month of the file stops it. Full-stack: a visitor sees an empty map before publication and the data after |

## Phase 2: identity and security

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 2.1 | Accounts and sessions | done | `23f2295`, `b772470`, `63ab66b` | 36 HTTP tests in `accounts.integration.test.ts`: lockout with parallel guesses, token rotation and copied tokens, reset, invitations, races between password changes and sign-outs, requests from other websites, same answer for unknown addresses. Two separate reviews led to `b772470` and `63ab66b`; the race tests were seen to fail on the code before |
| 2.2 | Web sign-in | done | `125e8b1`, `4032bbe` | `e2e/sign-in.spec.ts` (return path, other tabs, unreachable server), `lib/__tests__/auth.test.ts` (slow and hanging renewals, change of person), screenshots at 360 and 1440 px in both themes; `pnpm test:fullstack` signs everyone in for real |
| 2.3 | User management | done | `23f2295`, `125e8b1` | `users.integration.test.ts`: two admins demoting each other leave one, disabling ends access at once, links sent through a local mail server; `e2e/users.spec.ts` |
| 2.4 | TOTP two-factor | done | `f2ffffb`, `f4c5bf8`, `63ab66b` | `two-factor.integration.test.ts` (15 tests): replayed codes, parallel use, guessing limits, recovery codes, compulsory for admins, secret rotation; codes checked against the RFC 6238 vectors; `e2e/sign-in.spec.ts`; the QR code on the screenshots decodes to the right address |
| 2.5 | OIDC | done | `f484227`, `24666a5` | `oidc.integration.test.ts` (14 cases) against `oidc-provider`, a real provider on this machine: PKCE, state, nonce, replayed and foreign answers, claims to role and region, last administrator kept; `e2e-fullstack/sso.spec.ts` signs in with a browser across two sites. SAML through a broker is documented in `docs/single-sign-on.md` |
| 2.6 | No accidental admin (F4) | done | `23f2295` | `config/env.test.ts`, `middleware/auth.test.ts`: no secret, no start; `AUTH_DISABLED=true` refused in production |
| 2.7 | Scope everywhere (F5) | done | `43c0ab7`, `a216b62`, `011b04f` | `access-control.integration.test.ts` visits every route with every role and fails for routes it does not know, searches all answers to a limited account for traces of another region, and compares the refusals of foreign and unknown regions. A security review found six more places (upload findings, approvals, freshness, notes, rules, reports); each has a test now. `e2e/users.spec.ts` covers the notice |
| 2.8 | Hardening (F6) | done | `1b9e9eb`, `ae1d365`, `c449492`, `17a6b0c`, `682a9ad` | `rate-limit.integration.test.ts` (two processes at once, invented addresses, trusted proxy, Redis refusing and hanging, only failures counted, per account), `config/env.test.ts` (start-up refusals), `workbook-guard.test.ts` (real zip bombs), `utils/health.test.ts` (metrics token, health without internals, body limit, cache headers). Caddy was run with the resolved Compose settings, also behind a second proxy; the full-stack journey runs under the same content policy |
| 2.9 | Audit integrity | done | `cb1ffa9` | `audit-integrity.integration.test.ts`: update, delete and truncate are refused by PostgreSQL for the trail and the approval and lock history; the retention job removes only what is past `AUDIT_RETENTION_DAYS`, never younger than a year, and records it |

## Phase 3: finish the workflows

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 3.1 | Scheduled reports | done | `62af1d5`, `a9ba705`, `cf7e1ea` | `report-schedules.integration.test.ts` (runs once with several workers, late runs report the month they were due for, limits and role judged at each run); `e2e/report-schedules.spec.ts`; screenshots at 360 and 1440 px |
| 3.2 | Alert inbox | done | `019498c`, `efbd5fc`, `cf7e1ea` | `alert-inbox.integration.test.ts` (scope, read state per person, audit, alerts that return); `e2e/alerts.spec.ts` with bell and preferences |
| 3.3 | Saved views | done | `1de2cb4` | `saved-views.integration.test.ts` (hidden from people whose regions do not cover it); `e2e/saved-views.spec.ts` |
| 3.4 | Reports on locked periods | done | `62af1d5` | Migration 031 drops the trigger; the test "may be about a locked month" makes a report on one |
| 3.5 | Templates that work (F9) | done | `cd50bc2`, `a975e7e`, `3b70975` | `report-layout.test.ts` (the same cases on server and web), `visual-report.integration.test.ts` (a viewer gets 403, also by repeating an old report), `ReportBuilderPage.test.tsx`, `e2e/report-builder.spec.ts`, and the full-stack journey makes a report from a template |
| 3.6 | Visual PDF | done | `cd50bc2`, `a975e7e`, `3b70975` | `visual-report.integration.test.ts` with a real Chromium: map in the file, plain PDF when the page or the browser fails. The production image was tried by hand: draws, is refused the name `web`, and ends itself 72 s after Chromium was frozen. A national report over 12 months takes 2.5 s |
| 3.7 | Job reliability | done | `62af1d5`, `cf7e1ea`, `21d84cd` | `failed-work.integration.test.ts`: a broken upload is listed with its cause and succeeds after a retry; work that keeps vanishing stops after three times. Page `/admin/failed-work`, `e2e/failed-work.spec.ts` |
| 3.8 | Notifications | done | `c737c04`, `efbd5fc`, `cf7e1ea` | `messages.integration.test.ts` against a local mail server that refuses, hangs up at each step or has another password; preferences on `/profile`; `whatsapp-adapter.ts`, not called by anything |

## Phase 4: analysis and experience

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 4.1 | Split `MapPage.tsx` | done | `1e3d3cc` | `MapPage.tsx` is 237 lines; done early because item 1.x changed every part of it. `e2e/map-dashboard.spec.ts` passes |
| 4.2 | Drill-down | done | `cac3fc5`, `8140fc2` | `analysis.integration.test.ts` (province equals the sum of its regencies, 404 for anything that is no province, scope), `MapRoute.test.tsx`, `e2e/map-dashboard.spec.ts`; screenshots with 514 regions at 360 and 1440 px, light and dark |
| 4.3 | Comparison | done | `cac3fc5`, `8140fc2` | `comparison-service.test.ts` for each reason that forbids a percentage, `analysis.integration.test.ts` for map, provinces and overview |
| 4.4 | Anomaly flags | done | `cac3fc5`, `8140fc2` | `comparison-service.test.ts` checks the formula, its fallback and the limits; `analysis.integration.test.ts`; explained on map, table and analytics page |
| 4.5 | Forecast | done | `cac3fc5`, `8140fc2` | `forecast-service.test.ts` (season, backtest, each reason for no projection), `analysis.integration.test.ts` against stored targets |
| 4.6 | Map quality | done | `e38616b`, `cac3fc5`, `8140fc2` | With 514 regions and 117,000 payments: choropleth 274 ms uncached and 78 ms cached; boundaries once instead of 760 of 800 kB with every month. Vector tiles were not needed, see ADR-015. Load with 50 users follows in 5.4 |
| 4.7 | Executive dashboard | done | `79ef143` | `analysis.integration.test.ts` (range sums, running totals, coverage), `AnalyticsPage.test.tsx`, `ReportingMatrixTable.test.tsx`; looked at with 514 regions at 360 and 1440 px, light and dark |
| 4.8 | Dark mode, responsive and accessible | done | `64c7da2` | `e2e/every-page.spec.ts`: each page in light and dark without serious or critical axe findings, no light surface in the dark, one main heading, nothing wider than 360 px; tried against a page with its dark class removed, where it fails |
| 4.9 | Help | done | `48ea374` | `HelpPage.test.tsx` (guides per role, and every button and page they name exists), `e2e/help.spec.ts`; the Excel template with instructions and region codes comes from `GET /api/uploads/template` |
| 4.10 | PWA | done | `ee0c2f0` | Reviewed; fixes in `544f53c`. `kept-data.test.ts` and `auth.test.ts` (whose figures, late answers, leaving without a connection), and the full-stack journey, which goes offline, reads on, signs out offline and finds nothing left |
| 4.11 | Integration API | done | `5caba24` | `integration-api.integration.test.ts` (keys, scopes, limits, exact figures, a real receiver that checks the signature and reads the figures at once, retries, AUTH_SECRET rotation, internal addresses), `integration-openapi.test.ts` (valid OpenAPI 3.1, same routes, same as the committed copy), `outgoing-request.test.ts`, `integrations.spec.ts` |

## Phase 5: operations

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 5.1 | Production stack (F10) | done | `ab2af6d` | `pnpm test:production`: starts from nothing over HTTPS, only `web` published, no root, read-only, no secret in `docker inspect`, networks closed, everyone's journey, data after a full stop |
| 5.2 | Process split (F11) | done | `7cd47db` | `pnpm test:processes`: three migrations at once, refusal of an old database, workers killed mid-upload and mid-report, orderly and timed-out stops |
| 5.3 | Release pipeline | done | `7fe6f62` | `pnpm test:deploy` against a local stack: deploy, a version that ends at once, one that cannot be reached, missing images, rollback by hand; `release-images.sh` against a local registry, with clean images and with one that has holes. Not run on GitHub: that needs a tag and the deploy secrets |
| 5.4 | Backups | done | `7fe6f62` | `pnpm test:production`: backup is encrypted and recorded; an empty server with new secrets gets the same rows, sums and file hashes back |
| 5.5 | Observability | done | `b1e8431` | `pnpm test:production` with the profile on: targets up, every panel answers, log lines without secrets, a trace of a request; `promtool test rules`; `monitoring.test.ts`; `ErrorBoundary.test.tsx`; `scrub.test.ts` |
| 5.6 | Runbooks | done | `3124cbc`, `c5ee6d3`, `b7183ee`, `d101966`, `1fc95bb`, `c606491`, `96a18e1` | each of the eleven followed on the production stack; what was done and what was not is at its end. Found on the way and fixed: processes ended with the database, health asked only one of two Redis servers, outages were a nameless 500, a first deployment needed DNS, a backup that failed halfway counted as good, the steps for a new backup password locked everyone out, alerts did not reach a relay without TLS. Each has a check in `test:processes`, `test:deploy` or `test:production` |
| 5.7 | Demo data | done | `808544d` | `demo-data.test.ts`, `demo-data.integration.test.ts` (real pipeline, labelled for visitors and in reports, refuses production and real data); run for the whole country in 35 s and looked at in the app |

## Phase 6: proof

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 6.1 | Tests | done | `5d98c7c`, `37bd4af`, `3124cbc`, `028967f` | coverage floors in CI (server 94% of lines, web 81%); mocks are compared with recorded answers of the server; 36 pictures of the main pages; services that go away and come back in `pnpm test:processes` |
| 6.2 | Performance | done | `426efe6`, `bc69866`, `76d63f7`, `7d9d13d`, `3287391` | [Performance](../performance.md): ranking 137 ms and matrix 65 ms at p95 with 50 people, five years, two processors; map 14 ms cached and 85 ms not; first paint 1.72 s on slow 4G; 203 kB of scripts. A test compares the sums made beforehand with those made for the question |
| 6.3 | Security review | done | 3c0d90f..14df0d0 | ASVS 4.0.3 L2 gone through by a fresh reviewer (17 findings) and again after the fixes (9 more, 2 of them serious); all fixed or decided, see docs/security.md. Images without fixable high or critical holes, no secrets in 200 commits, CI repeats both. Production 11/11, backup 10/10, deployment 7/7 and process checks with the final images |
| 6.4 | Docs match reality | done | a8c0fbf, e63ad6f, e150c29, 9c86f8e | README followed from a fresh clone, both ways, after the development stack was repaired. Table reference written from the database and compared by a test. No dead links |

## Final sweep

Every page opened as visitor, viewer, limited operator and administrator on the production stack with demo figures, at 1440 and 390 px, each kind of control pressed (six at most of those that look the same), up to eight choices of each list tried, and pictures looked at in both themes. Found and fixed:

| Found | Commit |
|---|---|
| The ranking "Rata-rata bulanan" broke the analysis page. App and server had two names for it, and the mocks used the app's | `60beae3` |
| Title and filters of that page went away for a choice without figures, and with them the place of whoever uses a keyboard | `9343b86` |
| "Lihat detail" of the system state led to the about page; the states were in a hover text only | `144a809` |
| A link that a mail program had cut short offered "Coba lagi", which could not help | `00d9170` |
| The audit trail had two entries for each sign-in, names nobody could search for, and a column that was cut off | `efc4e15` |
| The about page told visitors about libraries, and that they were on an internal platform | `8d17273` |
| The accessibility test never reached the pages for people who are not signed in. They had a line with too little contrast | `66bb6b4` |
| The note on when figures change opened for a mouse only | `00d9170` |
| Operators could set targets through the API, which are public at once; the page was for administrators only | `18877ff` |

The round after these fixes, on the build that has them: 1,372 controls on the desktop and 808 on the phone, nothing new.

A last independent look at the corrections of the security review and of this sweep found a crafted file that could still end the worker, and three smaller things: `931f960`, `cf20693`, `3505935`.

## Decisions

Choices made where the mission left room. Newest last.

| Date | Decision | Why |
|---|---|---|
| 2026-12-24 | Object storage: `pgsty/silo`, pinned by release and digest | It is the renamed, maintained continuation of the `pgsty/minio` image (which stopped in August 2026) and keeps the MinIO API, settings and on-disk format |
| 2026-12-24 | CI and images on Node 24, tested on 22 as well | Node 22 is the oldest version the dependencies support; Node 24 has the longer support window |
| 2026-12-24 | App images on `node:24-bookworm-slim` without Chromium | Nothing calls the visual report worker yet; Chromium returns with item 3.6 |
| 2026-12-24 | Boundaries from HDX COD-AB through a pinned npm package, not the newer official BIG set | BIG's terms forbid commercial resale of the data, so it is not an open licence; COD-AB is CC BY 3.0 IGO. BIG was used only to measure accuracy |
| 2026-12-24 | Removed the direct-save upload path and `UPLOAD_REQUIRE_CONFIRMATION` | It saved partial files without the preview and confirmation the PRD requires, and every import rule would have had to exist twice |
| 2026-12-24 | Uploads may not contain province-level amounts | A province is the sum of its kabupaten/kota (item 4.2); a separate province row would be counted twice or nowhere |
| 2026-12-24 | Fiscal rules: place outranks type | A kabupaten/kota or province rule for all types beats a national rule for one type, because regional agreements are the exception to the national default |
| 2026-12-24 | Targets are compared with gross revenue of the same region, month and type | Revenue without a target would otherwise raise the achievement; comparing by type also matches how targets are set |
| 2026-12-24 | Overwriting a published figure makes the new one unpublished; visitors keep the previous published figure | The alternative was to show visitors "Belum lapor" for a region that did report |
| 2026-12-24 | Files that count in thousands or millions are scaled, with a warning on every row | Rejecting them would send operators back to edit every amount by hand, which causes more errors than an acknowledged conversion |
| 2026-12-24 | Removed the choropleth and region-summary "caching" browser specs | They asserted Redis behaviour against the mock API. The server integration suite tests the real cache |
| 2026-12-24 | Every request looks up its session and account | One primary-key read (well under 1 ms) buys immediate effect of role changes, disabling and sign-out |
| 2026-12-24 | The Cakupan Wilayah page became part of Pengguna | Its list of users was guessed from uploads and audit rows; real accounts replace it |
| 2026-12-24 | Without a mail server, or when sending fails, the admin receives the invitation or reset link to pass on | Many offices have no SMTP access; refusing would leave them without accounts |
| 2026-12-24 | A row without a type next to typed rows is an error, as is a total next to its parts | Both would count money twice without anyone noticing |
| 2026-12-24 | Upload warnings are approved one by one, by id | Approving "all" could include warnings that appeared after the reviewer looked |
| 2026-12-24 | A signed device cookie gives known browsers their own count of wrong passwords | Otherwise anyone who knows an address could keep its owner locked out |
| 2026-12-24 | New people from the identity provider become `viewer`; `OIDC_ALLOWED_DOMAINS` is compulsory | Without it, a public provider such as Google would let in anyone with an account there |
| 2026-12-24 | A region claim that is missing or unknown refuses the sign-in | An account without regions may work on all of them, so a typing error at the provider would widen access |
| 2026-12-25 | Every figure in an uploaded file is imported or named, and the file's own totals are compared | Silent omissions were the most common fault that reviews found, and nobody notices them later |
| 2026-12-25 | Letterheads, legal grounds and remarks never decide type, month or subject; a title that contradicts the sheet name asks for approval | Agency names contain tax names, and sheets are copied and only half renamed |
| 2026-12-25 | Budgets, "Target 2026" and targets beside running totals are left out by name | Petakeu keeps targets by month; storing a year's target every month would multiply it by twelve |
| 2026-12-25 | A summary sheet that only repeats or adds up others is excluded with one notice; equal sheets with other names are not | It saves hundreds of corrections, while two equal instalments stay real money |
| 2026-12-25 | A region outside someone's limits and one that does not exist get the same 403 | Otherwise the answer would tell which regions exist or hold data |
| 2026-12-25 | Reports disappear for their maker when a region in them leaves their limits | The file cannot be cut to size afterwards, and a kept link would undo the change |
| 2026-12-25 | Request limits count by address (/64 for IPv6) before sign-in and by account for uploads and reports | People behind one office address must not block each other's work |
| 2026-12-25 | Caddy replaces nginx in the web container and proxies the API | One origin for the cookies, automatic certificates, and one process less to configure |
| 2026-12-25 | The audit trail is kept forever unless a retention of at least a year is set | Nobody should lose evidence by default; a year is the shortest period a yearly audit can work with |
| 2026-12-25 | Rows about regions outside the uploader's limits are left out of the file when it is read | Comparing them with stored data would show other regions' figures, and files for a whole province are normal |
| 2026-12-25 | E-mails wait in a table and are written with the change they report; one that may have arrived is not sent again by itself | A lost mail can be found and sent again by a person, a second copy cannot be taken back |
| 2026-12-25 | One sender and one set of SMTP settings; the older mail settings do nothing any more | Five overlapping ways to say who sends what had already drifted apart |
| 2026-12-25 | Weekly schedules report the month so far, monthly ones the month before the day they were due | Figures are kept by month, and a late start must not skip a month |
| 2026-12-25 | Report files go through the API and are kept for 30 days | A link to the storage works for anyone who gets hold of it, also after rights change |
| 2026-12-25 | The daily alert summary is off until someone asks for it | Everyone in the agency would otherwise get a mail every day from the first day on |
| 2026-12-25 | Shared views show only to people whose regions cover every region they name; a view that names none shows to all | Name and filters of a view say something about the region, while a view without one shows each reader their own |
| 2026-12-25 | Columns and settings that the previous release needs are removed one release later | The previous image must keep working after a rollback |
| 2026-12-25 | The browser that draws PDFs runs in a container of its own; without it, or when it fails, a plain PDF takes its place | It holds no secret and reaches nothing but the print page, and a report is never lost to it |
| 2026-12-25 | A percentage is shown only when both sides cover the same regions and months | Otherwise it tells who reported, not what was collected |
| 2026-12-25 | Boundaries are a request of their own instead of vector tiles | They were 95% of each map response and never change with the month; the budget is met without another renderer |
| 2026-12-25 | A reported zero has its own class on maps, except for visitors, who see it in the lowest group | The legend of the lowest group starts above zero; to visitors "zero" would be a figure |
| 2026-12-25 | The last figures stay on the device for the person who saw them, until they sign out or a week passes | Reading in a meeting without a connection is what the item is for; ADR-016 names what it means on shared computers |
| 2026-12-25 | The integration API gives published figures only, whatever the key | Outside systems copy what they read; figures that wait for approval must not leave Petakeu |
| 2026-12-25 | Webhooks follow the Standard Webhooks specification and carry no amounts | Ready-made libraries check the signature, and a wrongly entered address learns no figures |
| 2026-12-25 | Region limits of an account are read with each request instead of cached for 30 s | With several processes a removed region would stay readable in the others; the query takes about a millisecond |
| 2026-12-25 | PostgreSQL, Caddy and restic come from images of our own | The PostGIS image stays on PostgreSQL 16.4 and Caddy and restic were built with an older Go; each had known holes with fixes. Ubuntu packages and a pinned Go module bring them in with every build |
| 2026-12-25 | A comparison also needs the same revenue types on both sides | Found in review: a type that is not reported yet looked like a fall of 89% |
| 2026-12-25 | The file of an upload can be downloaded by its sender and by people without a limit on regions | It may hold regions that a limited colleague must not see, which the rows on screen leave out |
| 2026-12-25 | Only the database and storage of the stack itself are supported in production | Backup, restore, updates and the rebuilding of indexes work with those. An external one would need all of that a second time, untested. |
| 2026-12-25 | A file may hold 35,000 figures | More than a year of all regions with five types. One of 59,000 rows ended the worker, the API and the database; people can split a file by year. |
| 2026-12-25 | The overview has a budget of 1 s for 50 people, not 200 ms | The mission names ranking and matrix. The overview answers seven questions at once; without a crowd it takes 80 ms. |
| 2026-12-25 | Whoever uploaded or saved a file does not approve it, while an uninvolved administrator exists | PRD asks for approval, and one person doing all of it approves nothing. An office with one administrator must still be able to work |
| 2026-12-25 | People who came through single sign-on use nothing else, and newcomers need a role from the provider or an invitation | Otherwise whoever the agency lets go keeps a password here, and everyone at the agency sees unpublished figures |
| 2026-12-25 | api and worker use a database role for rows only | What they never need cannot be misused through them: changing tables, or taking the triggers off the audit trail |
| 2026-12-25 | The development page /api/docs was removed | It described 12 of 127 routes and named servers that do not exist; the integration API has a complete document |
| 2026-12-25 | Comments, charts, pictures and tables in workbooks are not read | ExcelJS fails on those of other programs, and no figure is only there |

## Differences from the mission text

Where the code did not match what MISSION.md describes.

- Section 3 says 831 tests pass. At the same commit one server test fails under parallel load (see Baseline).
- F1 says CI is red. The Actions API lists no runs at all for this repository, so there was nothing to read; CI state is judged from the first run after this commit.
- F9/F2 are wider than described. Reports for a selected province totalled Rp 0 because province ids were matched against kabupaten/kota rows (fixed in `75b804b`), and several seeded BPS codes are wrong, not only the shapes (for example `3271` is Bandung in the seed and Bogor at BPS).
- The security overrides in `pnpm-workspace.yaml` were never applied: pnpm 8 reads them only from `package.json`.
- Eight browser tests were parked as `fixme` or skipped, so the browser job could not have passed its own no-skips check.
- A confirmed upload has no approval workflow until someone submits it. Item 1.7 must not treat such uploads as legacy data, or unpublished figures would be public.
- Item 4.1 asks to split `MapPage.tsx` without behaviour change. It was split together with the 1.x data changes; the dead arrow buttons on the KPI cards were removed at the same time.
- Item 2.1 was marked done before `AUTH_SECRET_PREVIOUS` existed and with 10-minute access tokens; both were corrected with item 2.4.
- Whoever approved an upload saw only its file name, although PRD and help speak of reviewing the data. Found while the mocks were compared with the API; the dialog now shows sums, rows, warnings and the original file.
- The review of phase 5 found 27 points, all closed: backups, restore and deployment were written anew with `pnpm test:backup`; large files; the disk alert for every disk; demo data marked in the integration API; no visitor addresses in traces; [Upgrading](../upgrading.md) rehearsed with the version this work began with. IPv6 could not be tried here.

## Blocked on a human
- Push the tag `v1.0.0-rc.2` (rc.1 never got one): this session gets a 403 for anything but `main`. The command is in the [final report](FINAL_REPORT.md#what-you-have-to-do-to-go-live), step 4.
- (Solved by the owner on 25 December 2026: GitHub now starts CI for each push by itself. Before, it had to be started with `workflow_dispatch`.)
- Check the 26 BPS codes that changed when Papua was split (92xx, 95xx, 96xx, 97xx in `apps/server/data/regions/codes.csv`) against <https://sig.bps.go.id/bridging-kode>, which this environment cannot reach. One of them (9202, Kabupaten Sorong) is confirmed by the BPS office's own address; the rest come from general knowledge of the BPS list. Correcting one is a one-line change that the next start applies.
