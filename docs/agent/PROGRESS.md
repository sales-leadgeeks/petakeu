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
| 0.1 | CI green | todo | | |
| 0.2 | Object storage | todo | | |
| 0.3 | Dependencies | todo | | |
| 0.4 | Full-stack E2E | todo | | |
| 0.5 | Integration suite passes | todo | | |

## Phase 1: correct data

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 1.1 | Real regions | todo | | |
| 1.2 | One definition of amounts (F8) | todo | | |
| 1.3 | Fiscal rules engine | todo | | |
| 1.4 | Revenue types | todo | | |
| 1.5 | Missing data | todo | | |
| 1.6 | Import fidelity | todo | | |
| 1.7 | Publishing visibility (F7) | todo | | |

## Phase 2: identity and security

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 2.1 | Accounts and sessions | todo | | |
| 2.2 | Web sign-in | todo | | |
| 2.3 | User management | todo | | |
| 2.4 | TOTP two-factor | todo | | |
| 2.5 | OIDC | todo | | |
| 2.6 | No accidental admin (F4) | todo | | |
| 2.7 | Scope everywhere (F5) | todo | | |
| 2.8 | Hardening (F6) | todo | | |
| 2.9 | Audit integrity | todo | | |

## Phase 3: finish the workflows

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 3.1 | Scheduled reports | todo | | |
| 3.2 | Alert inbox | todo | | |
| 3.3 | Saved views | todo | | |
| 3.4 | Reports on locked periods | todo | | |
| 3.5 | Templates that work (F9) | todo | | |
| 3.6 | Visual PDF | todo | | |
| 3.7 | Job reliability | todo | | |
| 3.8 | Notifications | todo | | |

## Phase 4: analysis and experience

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 4.1 | Split `MapPage.tsx` | todo | | |
| 4.2 | Drill-down | todo | | |
| 4.3 | Comparison | todo | | |
| 4.4 | Anomaly flags | todo | | |
| 4.5 | Forecast | todo | | |
| 4.6 | Map quality | todo | | |
| 4.7 | Executive dashboard | todo | | |
| 4.8 | Dark mode, responsive and accessible | todo | | |
| 4.9 | Help | todo | | |
| 4.10 | PWA | todo | | |
| 4.11 | Integration API | todo | | |

## Phase 5: operations

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 5.1 | Production stack (F10) | todo | | |
| 5.2 | Process split (F11) | todo | | |
| 5.3 | Release pipeline | todo | | |
| 5.4 | Backups | todo | | |
| 5.5 | Observability | todo | | |
| 5.6 | Runbooks | todo | | |
| 5.7 | Demo data | todo | | |

## Phase 6: proof

| ID | Item | Status | Commit | Evidence |
|---|---|---|---|---|
| 6.1 | Tests | todo | | |
| 6.2 | Performance | todo | | |
| 6.3 | Security review | todo | | |
| 6.4 | Docs match reality | todo | | |

## Decisions

Choices made where the mission left room. Newest last.

| Date | Decision | Why |
|---|---|---|

## Differences from the mission text

Where the code did not match what MISSION.md describes.

- Section 3 says 831 tests pass. At the same commit one server test fails under parallel load (see Baseline).
- F1 says CI is red. The Actions API lists no runs at all for this repository, so there was nothing to read; CI state is judged from the first run after this commit.

## Blocked on a human

Nothing yet.
