# Security

What protects Petakeu, where it is in the code, and what the people who run it have to do. The reasons behind accounts and
sessions are in [ADR-013](adr/013-own-accounts-and-sessions.md).

## Who may do what

| Role | May |
| --- | --- |
| Visitor (no account) | See published figures on the map |
| `viewer` (Pengamat) | See all confirmed figures, analytics and alerts; make reports |
| `operator` | Also upload files, set targets, write notes, and submit and review uploads |
| `admin` | Also approve, publish, lock periods, and manage rules, accounts, aliases and the audit trail |

`requireAuth` and `requireRole` guard every route; `allowVisitors` marks the few that answer without an account. Accounts other
than administrators can be limited to regions, see [Region Scoping](ARCHITECTURE.md#region-scoping).
`access-control.integration.test.ts` lists every route with the least role it needs, and fails when a new route is missing there.

## Accounts and sessions

- **First administrator**: `pnpm --filter @petakeu/server create-admin --email nama@instansi.go.id --name "Nama Lengkap"`
  (in the production image: `node dist/cli/create-admin.js …`). It prints a one-time link to choose a password. For an existing
  account the same command makes it an administrator again and prints a reset link.
- **Everyone else** is invited at `/admin/users`, with a role and regions. Without a mail server, or when sending fails, the
  administrator gets the link to pass on.
- **Requests** carry an access token of 15 minutes that names a session. The server reads that session and the account every
  time, so a changed role or a disabled account counts from the next request.
- **Renewal** uses an `HttpOnly`, `SameSite=Strict` cookie that is replaced each time. A copied one ends the session.
- **Passwords** need 12 characters and are hashed with scrypt. Five wrong attempts lock an address for a growing time.
- **Authenticator app** (TOTP) with recovery codes; `REQUIRE_ADMIN_TWO_FACTOR=true` makes it compulsory for administrators.
- **Single sign-on** through OpenID Connect, see [Single sign-on](single-sign-on.md).
- **Ending access**: people end their sessions at `/profile`; administrators end sessions, disable accounts and make reset links
  at `/admin/users`. The last administrator cannot be removed.

## Requests

| Protection | Where |
| --- | --- |
| Only the app's own address may call the API from a browser (`APP_PUBLIC_URL`, `CORS_ORIGIN`) | `config/origins.ts` |
| Requests per visitor and account, see below | `middleware/rate-limit.ts` |
| Bodies up to 1 MB; 5 MB for `/api/uploads`; files up to 10 MB | `server.ts`, `middleware/upload.ts` |
| Bodies checked with Zod; SQL only with parameters; malformed ids answer 400 | `validators/`, `utils/error-handler.ts` |
| Answers are `private, no-cache`, so no proxy keeps them | `server.ts` |
| Errors say what the person can do, and nothing about the inside | `utils/error-handler.ts` |

| Limit | Requests | Counted by |
| --- | --- | --- |
| Whole API | 3,000 in 5 minutes | account, or address for visitors |
| Signing in, codes, links | 100 failures in 10 minutes | address |
| Asking for a reset link | 20 in an hour | address |
| Uploads | 30 in 10 minutes | account |
| Reports | 30 in 10 minutes | account |

Redis holds the counts for all server processes; when it does not answer within 0.2 seconds, each process counts for itself. An IPv6 visitor is the whole
/64 network. `RATE_LIMIT_FACTOR=2` doubles all limits, for example when a large office shares one address. Refusals show in the
metric `petakeu_rate_limited_total`.

**The visitor's address** is that of the connection, unless `TRUST_PROXY` says how many proxies stand in front. With the
supplied Compose file that is 1 (Caddy), and the API can be reached through Caddy only. With a load balancer or CDN in front of
Caddy, name its addresses in `TRUSTED_PROXIES`; otherwise all visitors share one limit and one address in the audit trail. Never
name a network that visitors connect from, because then they could invent their address.

## Other systems

- [API keys](integration-api.md) read published figures and nothing else. Only their SHA-256 hash is stored. They end within a year and stop at once when revoked. Making and revoking them is on the audit trail.
- Webhooks carry no figures. Each call is signed with a secret that is stored encrypted with `AUTH_SECRET`.
- A webhook cannot be aimed at the database, at a cloud's metadata service or at anything else inside the network: the address is checked again each time it is called, and redirects are not followed. `WEBHOOK_PRIVATE_HOSTS` names the exceptions.

## Files people upload

- The content decides the type, not the name. Only `.xlsx` and CSV are read; the original name is never part of a storage path.
- An `.xlsx` is unpacked once with limits before anything reads it: 150 MB, 2,000 parts, 1 million cells
  (`services/workbook-guard.ts`). Sizes stated in the archive are not believed. A sheet has at most 100,000 rows and 400 columns.
- Text in exported files never becomes a formula: Excel cells are typed as text, CSV cells get an apostrophe.

## The browser

Caddy (`apps/web/Caddyfile`) sends the headers. The policy allows scripts, fonts and connections from the app's own address
only, and no inline scripts. Inline styles stay allowed, because the dialog library writes them. Map tiles are the one
outside source:

- `CSP_IMG_SOURCES` replaces the tile servers in the policy when you use others.
- `CSP_CONNECT_SOURCES` adds addresses when the API has its own.

`vite preview` sends the same headers, so the full-stack browser test runs under the real policy.

## What outsiders can see of the server

`/healthz`, `/ready` and `/live` say only whether it works. The state of each part is on the dashboard, for people who are signed
in. `/metrics` needs `METRICS_TOKEN` as a bearer token; without one, production does not serve it, and Caddy never passes it on.

## Settings the server insists on

In production it does not start with a missing `AUTH_SECRET` (32 characters), `APP_PUBLIC_URL`, `DATABASE_URL` or storage
credentials; with well-known passwords for the database or storage; with `AUTH_DISABLED=true`; or with `RATE_LIMIT_FACTOR=0`.

**To replace `AUTH_SECRET`**, move the old value to `AUTH_SECRET_PREVIOUS`, restart, and remove it after a day. If the old one
leaked, remove it right after the first start.

## Audit trail

Sign-ins, failures, account changes, uploads, approvals, publications, rules, locks and exports are recorded with who, when and
from which address, and shown at `/admin/audit`. Passwords, links and codes are never in it.

The database refuses to change or remove these rows, and those of the approval and lock history (migration 029).
`AUDIT_RETENTION_DAYS` (at least 365) lets a nightly job remove older entries of the trail; it records how many. Without it
nothing is ever removed. Whoever administers the database can still take the triggers away. If that matters to you, also send
the server's log, which holds the same requests, to a system they do not manage.

## Personal data

Petakeu stores names, office e-mail addresses, sign-in times and network addresses of the people who work with it. It stores
nothing about taxpayers: uploads hold one figure per region, month and type. The original files are kept, so agencies must not
upload files with names of taxpayers in them. Under UU No. 27/2022 (Pelindungan Data Pribadi) the agency that runs Petakeu is
the data controller.

## For the people who run it

- Open only ports 80 and 443. The database, Redis, storage and API belong in the private network.
- Keep secrets out of the repository and give the environment file mode 600.
- Dependencies: `pnpm audit --prod` runs in CI and fails on high findings.
- **An account was taken over**: disable it at `/admin/users` (this ends its sessions), read its entries in the audit trail, then
  send a reset link. **A secret leaked**: replace it as above. **Published figures are wrong**: upload the corrected file and
  publish it; the audit trail keeps both.
