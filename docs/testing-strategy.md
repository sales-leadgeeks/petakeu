# Testing

What is tested where, and how to add a test. What runs in CI, and what to do when it fails, is in
[CI, Releases and Deployment](ci-cd-pipeline.md).

| Kind | Where | Needs | Command |
| --- | --- | --- | --- |
| Unit | `*.test.ts(x)` next to the code | Nothing | `pnpm test` |
| Integration | `apps/server/src/integration` | Docker | `pnpm test:integration` |
| Browser, against mocks | `apps/web/e2e` | Nothing; it starts the web app itself | `pnpm test:e2e` |
| Pictures of the main pages | `apps/web/e2e-visual` | Docker | `pnpm test:visual` |
| Browser, against the real server | `apps/web/e2e-fullstack` | Docker | `pnpm test:fullstack` |
| Processes that are killed, services that go away | `scripts/run-process-checks.mjs` | Docker | `pnpm test:processes` |
| The production images and their settings | `scripts/run-production-e2e.mjs` | Docker | `pnpm test:production` |
| Backup and restore; deployment and going back | `scripts/run-backup-checks.mjs`, `run-deploy-checks.mjs` | Docker | `pnpm test:backup`, `pnpm test:deploy` |
| Speed under load | `scripts/run-performance-checks.mjs` | Docker, a quiet computer | `pnpm test:performance` |

A browser for Playwright comes with `pnpm --filter @petakeu/web exec playwright install chromium`, or name one in
`PLAYWRIGHT_CHROMIUM_PATH`.

## Where a new test belongs

- **A calculation, a parser, a rule**: unit test. Services that only pass on a query do not get one with a mocked database; it would
  repeat the query and prove nothing.
- **SQL, permissions, a queue, a transaction**: integration test. There is one database for all of them, so files run one after another.
  Each cleans up what it made, and must not count on an empty table.
- **A new route**: add it to `ROUTES` in `access-control.integration.test.ts`, which fails otherwise, and to `api-shapes.integration.test.ts`.
- **A new page or a changed flow**: browser test against mocks, for all states. What must work from end to end also belongs in the
  full-stack journey, which is slow and therefore short.
- **A file that was read wrongly**: a case in `upload-real-files.test.ts`, with a table like the one in the file.

One integration test, against the services of `docker-compose.dev.yml`:

```bash
PETAKEU_INTEGRATION=1 pnpm --filter @petakeu/server exec vitest run --project integration src/integration/targets
```

## Rules

- A failing test is not skipped, loosened or mocked around. It changes when the intended behaviour does, and the commit says why. CI fails
  when a test is skipped.
- Mocks answer like the server. `api-contract.test.ts` compares them with answers recorded from it.
- A test that sometimes fails has a cause. Find it before running it again: more than once it was a fault that people would have met too.
- Coverage may not fall below the floors in `apps/server/vitest.config.ts` and `apps/web/vite.config.ts`.
- Every page is checked with axe, in light and dark, on a phone and on a desktop. No serious or critical finding is accepted.
