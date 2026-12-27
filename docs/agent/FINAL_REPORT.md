# Final Report

Petakeu, 25 December 2026, to be tagged `v1.0.0-rc.2` together with the new map page and the newer versions of 26 December. The assignment is in [MISSION.md](MISSION.md), each item with its evidence in
[PROGRESS.md](PROGRESS.md).

**In short:** all 51 items are done. Petakeu runs from the documented steps, everything in the definition of done has been tried and works,
and what is missing now are things only the agency can bring: a server, a domain, a mail account, official confirmation of 26 region codes,
and real files.

## What was built

- **Figures that can be trusted.** 38 provinces and 514 kabupaten/kota with official codes and real boundaries instead of invented ones. One
  definition of revenue behind the map, analytics, rankings, reports and exports. Shares by type, place and month instead of a fixed 15%.
  "Belum lapor" and Rp 0 are never confused.
- **An import that reads what agencies send**: titles, units, months across or down, several tables and sheets, totals. Every figure is
  imported or named, and nothing is saved before somebody has looked at it.
- **Approval that means something**: visitors see published figures only, and whoever brings a file in does not approve it.
- **Accounts**: invitations, second factor, single sign-on, limits to regions that hold everywhere, and an audit trail that nobody can change.
- **Analysis**: from Indonesia to one kabupaten/kota, comparisons that say when they cannot be made, unusual amounts, projections with their
  error, PDF and Excel reports with templates, by schedule, by mail.
- **For other systems**: keys, a documented API and signed calls after each publication.
- **Running it**: one Compose file with HTTPS, encrypted backups, updates that go back by themselves, monitoring, and eleven runbooks that
  were each followed.

## The definition of done

| Asked for | Shown by |
| --- | --- |
| 1. Every item done or blocked on a person | [PROGRESS.md](PROGRESS.md): 51 done, none blocked. What needs a person is listed below |
| 2. CI green, nothing skipped | All seven jobs green on the last pushes ([runs](https://github.com/sales-leadgeeks/petakeu/actions/workflows/ci.yml?query=branch%3Amain)), and the workflow "Release" takes no commit without that. CI fails when a test is skipped |
| 3. Production starts from the documented steps, and the first administrator signs in | `pnpm test:production`, 11 of 11: from nothing over HTTPS, in CI on every push. The deployment guide was followed from a fresh clone of `main` up to the first sign-in with a second factor, and the README for development, both ways |
| 4. The journey against it, for each role | The same run: a messy workbook from upload over correction, approval and publication to map, PDF and Excel, as operator, administrator, viewer and visitor |
| 5. Budgets | `pnpm test:performance`, all met with five years of figures and 50 people at once on two processors: ranking 137 ms and matrix 65 ms of 200, map 14 ms of 300 cached and 85 ms of 1,000 not, import of 500 rows 0.6 s of 3, first load of the map 1.7 s of 2.5 on slow 4G, scripts 203 kB of 250. No serious or critical accessibility finding, and no known hole in production dependencies. [Performance](../performance.md) |
| 6. Backup, restore, upgrade from migration 019, rollback | `pnpm test:backup` 10 of 10 and `pnpm test:deploy` 7 of 7. The upgrade was made with a whole installation of the first commit, and again with its database and this version. Each time all 78 figures, a note, a locked month, a target, a publication and a report were there afterwards, and the first time its stored file as well |
| 7. Final sweep | As visitor, viewer, limited operator and administrator, at 1440 and 390 px: 2,180 controls pressed on the production stack in the last round, with up to eight choices of each list, without a new finding. Of controls that look the same, such as the cells of the matrix, six on each page were pressed. Every page in light and dark is checked for accessibility in CI. The first round found nine things, all fixed; they are listed in [PROGRESS.md](PROGRESS.md#final-sweep). The PRD was compared line by line: [where the product differs](../PRD.md#9-where-the-product-differs) |

Reviews by somebody who had not written the code were made of imports, accounts, analysis, operations and security. Each found something, also
the last two, which looked at the corrections of the one before; the last found nothing that affects ordinary use.

## Decisions made for you

The complete list with reasons is in [PROGRESS.md](PROGRESS.md#decisions). These are the ones you may see differently:

| Decision | To change it |
| --- | --- |
| Nobody approves a file they uploaded, while another administrator could | `APPROVAL_BY_SECOND_PERSON=false` |
| People who come through single sign-on have no other way in, and need a role from the provider or an invitation | `OIDC_ALLOW_PASSWORDS=true`, `OIDC_DEFAULT_ROLE=viewer` |
| New servers ask administrators for an authenticator app | `REQUIRE_ADMIN_TWO_FACTOR=false` |
| Sessions last 7 days without use, 30 at most | A change in the code, see [Security](../security.md#what-was-looked-at-and-what-is-left) |
| The last figures stay on a device for a week, until somebody signs out | [ADR-016](../adr/016-reading-without-a-connection.md) |
| The audit trail is kept forever | `AUDIT_RETENTION_DAYS`, at least 365 |
| Report files are kept for 30 days | A change in the code |
| `.xls` files are refused, with instructions | [PRD](../PRD.md#9-where-the-product-differs) |
| Boundaries come from the open COD-AB data, not from BIG, whose terms forbid commercial use | Replace `apps/server/data/regions` |

## Known limits

- **One server.** `api` and `worker` can run several times; database, queues and files cannot without further work. When the server is gone,
  Petakeu is, until it is restored from a backup.
- **The import knows the layouts we could think of**, made after published examples. No real file of an agency was there to try.
- **Boundaries are of 2020**, adapted to 38 provinces. They are for looking, not for legal questions.
- **"Surplus" is revenue against target.** Spending is not collected.
- **Not tried, because it was not possible here**: the workflows "Release" and "Deploy" on GitHub (their scripts were), visitors over
  IPv6, a real identity provider and a real mail provider (both against servers made for tests), and tiles of OpenStreetMap, which this environment
  could not reach.
- Four advisories of medium severity are in tools for development (`pnpm audit`); in production there are none.
- The knowledge graph in `graphify-out/` is as old as before, because its command is not installed here. `.agents/` holds notes of earlier
  agents and was left alone; nothing uses it.

## What you have to do to go live

1. **Have the region codes confirmed.** 26 codes changed when Papua was divided (92xx, 95xx, 96xx, 97xx in
   `apps/server/data/regions/codes.csv`). Compare them with <https://sig.bps.go.id/bridging-kode>.
2. **Get a server** with 2 processors or more, 8 GB of memory and 50 GB of disk, a second place for backups, and a domain that points to it. Open
   ports 80 and 443 only.
3. **Get a mail account** for invitations, reports and alarms. Petakeu works without, but administrators then pass links on by hand.
4. **Set the tag.** The session that did this work may push to `main` only. When CI is green for its last commit, in a clone:

   ```bash
   git fetch origin && git tag -a v1.0.0-rc.2 -m "Petakeu 1.0.0, release candidate 2" origin/main && git push origin v1.0.0-rc.2
   ```

   This starts the workflow "Release", which builds, checks and publishes the images. Make them readable for the server on GitHub's
   "Packages" page, or build on the server instead: `scripts/deploy.sh --build v1.0.0-rc.2`.
5. **Install it** with the [Deployment guide](../deployment-guide.md). Keep `secrets/backup_password` somewhere else. Restore a backup once
   before you need to.
6. **Make two administrators**, both with an authenticator app. With one, nobody can check what they approve.
7. **Connect the identity provider**, if there is one, and keep one administrator who does not use it: [Single sign-on](../single-sign-on.md).
8. **Enter the shares** of the provinces under "Aturan Bagi Hasil", with the regulation they come from. The 15% that apply until then are an
   assumption.
9. **Upload a year of real files** on a test server and compare the totals with your own. Then do it on the real one, and publish.
10. **Watch it from outside**: an uptime check on `https://<site>/healthz`. Switch the monitoring on if there is somebody to read its mails.
