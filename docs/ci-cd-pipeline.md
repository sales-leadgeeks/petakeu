# CI, Releases and Deployment

## CI

`.github/workflows/ci.yml` runs for every push to `main`, every pull request, and by hand.

| Job | What it proves | Locally |
|---|---|---|
| Quality checks (Node 22 and 24) | Lint, types, unit tests, shell scripts, production build | `pnpm lint && pnpm typecheck && pnpm test && pnpm build` |
| Production dependency security audit | No known high or critical holes in dependencies | `pnpm audit --prod --audit-level high` |
| Isolated migration and service integration gate | Migrations on an empty database, twice; services against real PostgreSQL, Redis and storage | `pnpm test:integration` |
| Browser contracts | The web app with a mocked API: every route, light and dark, phone and desktop, accessibility | `pnpm test:e2e` |
| Full-stack journey | The built app without mocks, from upload to published figures and reports; then workers that are killed and stopped halfway | `pnpm test:fullstack`, `pnpm test:processes` |
| Production stack | The images and `docker-compose.prod.yml` from nothing over HTTPS; backup and restore; deployment, failure and rollback | `pnpm test:production`, `pnpm test:deploy` |

The tests that need services start their own with Docker, on random ports, and remove them afterwards. What they saw is in `.r4-evidence/`, and with the run on GitHub for 14 days.

## Releases

1. Update `docs/CHANGELOG.md` and wait until CI is green.
2. Tag the commit: `git tag v1.1.0 && git push origin v1.1.0`.
3. The workflow "Release" checks that CI passed for that commit, builds the five images, looks for known holes, and publishes them on GHCR. The release on GitHub lists the images with their digests and what each contains (SPDX).

A hole that has a fix and is high or critical stops the release. Building again brings in fixes of system packages. For others raise the version that is pinned in the Dockerfiles or in `docker/tools/go.mod`. `.trivyignore` names exceptions, each with a reason and an end.

Base images are pinned by digest. Renew them now and then: `docker buildx imagetools inspect node:24-bookworm-slim` shows the current one.

GitHub does not start workflows on a push to a fork until someone enables them on its "Actions" page.

## Deployment

`scripts/deploy.sh VERSION` on the server, or the workflow "Deploy". See the [deployment guide](deployment-guide.md).
