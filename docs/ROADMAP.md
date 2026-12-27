# Roadmap

What Petakeu does is in the [Changelog](CHANGELOG.md) and, for its users, on the page "Bantuan". This page is about what is left.

## Before the first release

These need a person of the agency:

- **BPS codes of Papua.** 26 codes changed when the provinces were split (92xx, 95xx, 96xx and 97xx in `apps/server/data/regions/codes.csv`).
  Compare them with <https://sig.bps.go.id/bridging-kode>. Correcting one is a change of one line, which the next start applies.
- **A server, a domain and a mail account**, see the [Deployment guide](deployment-guide.md).
- **A release on GitHub.** `v1.0.0-rc.2` is ready for its tag: see the [changelog](CHANGELOG.md). The workflows "Release" and "Deploy" need one and, for deploying, secrets of the server. Their scripts are
  tested in CI, the workflows themselves have never run.
- **The agency's identity provider**, when it has one. [Single sign-on](single-sign-on.md) is tested with a provider made for tests only.
- **The agency's own files.** The import is tested with many layouts that we made up after published ones. Try a year of real files on a test
  server first. What is refused or read wrongly belongs in `upload-real-files.test.ts`.

## One release later

The former release still needs these, so that one can go back to it. Remove them in the release after 1.0:

- The tables `rankfin_…`, which nothing has ever used.
- The columns `report_jobs.download_url`, `fiscal_alert_events.channels`, `uploads.file_url` and `staged_upload_rows.acknowledged_warning_ids`.

## Worth doing when somebody needs it

| What | When |
| --- | --- |
| Villages and districts (kecamatan, desa) on the map | When figures below kabupaten/kota are collected. Shapes then need vector tiles; for 514 regions one compressed file is faster |
| Realised spending, and with it a real surplus or deficit | When the agency can deliver spending by month. "Surplus" now means revenue against target, and the pages say so |
| Automatic delivery from SIPD or OMSPAN | When there is an agreement about access. The [Integration API](integration-api.md) only reads |
| Messages by WhatsApp | When there is a business account. Mails and the inbox do the same today |
| Security keys (WebAuthn) for people without single sign-on | When the agency has no identity provider and its risk asks for it |
| Several servers | When one is not enough or may not fail. `api` and `worker` can run several times already; the database, queues and storage are what needs a plan |
| Renewing pinned images and actions automatically (Renovate or Dependabot) | Soon. Until then [CI, Releases and Deployment](ci-cd-pipeline.md) says how to do it by hand |

## Decided against

| What | Because |
| --- | --- |
| Texts and advice written by a language model | Figures for auditors need methods that can be repeated and explained ([ADR-015](adr/015-explainable-analysis.md)) |
| Microservices, Kafka, Kubernetes | One server with containers carries the load that we measured ([Performance](performance.md)) many times over |
| Corrections without a connection | Two versions of a figure that nobody has compared are worse than waiting ([ADR-016](adr/016-reading-without-a-connection.md)) |
| Saving files without a preview | Every import rule would exist twice, and wrong figures would go in unseen |
