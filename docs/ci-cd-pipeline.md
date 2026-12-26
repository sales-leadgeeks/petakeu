# CI, Releases and Deployment

## CI

`.github/workflows/ci.yml` runs for every push to `main`, every pull request, and by hand.

| Job | What it proves | Locally |
|---|---|---|
| Quality checks (Node 26 and 24) | Lint, types, unit tests, shell scripts, production build | `pnpm lint && pnpm typecheck && pnpm test && pnpm build` |
| Production dependency security audit | No known high or critical holes in dependencies | `pnpm audit --prod --audit-level high` |
| Isolated migration and service integration gate | Migrations on an empty database, twice; all tests of the server against real PostgreSQL, Redis and storage, with their coverage | `pnpm test:integration` |
| Browser contracts | The web app with a mocked API: every route, light and dark, phone and desktop, accessibility; the main pages against their pictures | `pnpm test:e2e`, `pnpm test:visual` |
| Full-stack journey | The built app without mocks, from upload to published figures and reports; then workers that are killed and stopped halfway, and a database, Redis and storage that go away | `pnpm test:fullstack`, `pnpm test:processes` |
| Production stack | The images and `docker-compose.prod.yml` from nothing over HTTPS; backups and restores that are broken in every way we know; deployment, failure and rollback | `pnpm test:production`, `pnpm test:backup`, `pnpm test:deploy` |
| Performance, by hand only | The budgets of [Performance](performance.md) | `pnpm test:performance` |

The tests that need services start their own with Docker, on random ports, and remove them afterwards. What they saw is in `.r4-evidence/`, and with the run on GitHub for 14 days.

### When one of these fails

- **Coverage** (`apps/server/vitest.config.ts`, `apps/web/vite.config.ts`): the floors are just below what is reached. Write the missing test. Raise a floor when you can, never lower it.
- **"The API answers differently"** (`api-shapes.integration.test.ts`): an answer has other fields or types than recorded in `apps/web/src/test/api-shapes.json`. If that is intended, record it anew against the development services, and commit the file:

  ```bash
  PETAKEU_INTEGRATION=1 UPDATE_API_SHAPES=1 pnpm --filter @petakeu/server exec vitest run --project integration src/integration/api-shapes
  ```

- **`api-contract.test.ts`** of the web app: a mock gives something that the API does not, or lacks something. Correct the mock. Browser tests are worth no more than the mocks they run on.
- **Pictures** (`apps/web/e2e-visual`): `playwright-report/visual` shows each difference. If it is intended, run `pnpm test:visual --update` and look at each new picture before committing it. The browser runs in the container of Playwright, so any computer with Docker gives the same result. A new version of Playwright needs a new `e2e-visual/image`.

## Releases

1. Update `docs/CHANGELOG.md` and wait until CI is green.
2. Tag the commit: `git tag v1.1.0 && git push origin v1.1.0`.
3. The workflow "Release" checks that CI passed for that commit, builds the five images, looks for known holes, and publishes them on GHCR. The release on GitHub lists the images with their digests and what each contains (SPDX).

A hole that has a fix and is high or critical stops the release. Building again brings in fixes of system packages. For others raise the version that is pinned in the Dockerfiles or in `docker/tools/go.mod`. `.trivyignore` names exceptions, each with a reason and an end.

Base images are pinned by digest. Renew them now and then: `docker buildx imagetools inspect node:26-trixie-slim` shows the current one. A new major version of PostgreSQL needs more than that: see [Upgrading](upgrading.md#a-stack-with-postgresql-16).

GitHub does not start workflows on a push to a fork until someone enables them on its "Actions" page.

## Deployment

`scripts/deploy.sh VERSION` on the server, or the workflow "Deploy". See the [deployment guide](deployment-guide.md).
