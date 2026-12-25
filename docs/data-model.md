# Data Model

What the tables mean, how they hang together and which rules the database itself enforces. Every column is in
[Database schema](database-schema.md), which is written from the database.

```mermaid
erDiagram
    regions ||--o{ regions : "province of"
    regions ||--o{ payments : "collects"
    regions ||--o{ revenue_targets : "aims at"
    revenue_types ||--o{ payments : "kind of"
    uploads ||--o{ staged_upload_rows : "read into"
    staged_upload_rows ||--o{ upload_validation_findings : "warns about"
    uploads ||--o{ payments : "saved as"
    uploads ||--o| approval_workflows : "approved by"
    approval_workflows ||--o{ approval_workflow_events : "history"
    fiscal_rules }o--|| revenue_types : "shares"
    users ||--o{ user_sessions : "signed in"
    users ||--o{ user_region_scopes : "limited to"
    users ||--o{ report_jobs : "asks for"
    report_schedules ||--o{ report_jobs : "makes"
    regions ||--o{ fiscal_alert_events : "stands out"
```

## Four things to know first

- **`NULL` means not reported, `0` means a reported zero**, in every table, view and answer.
- **A month is the date of its first day.** `pg` returns it as local midnight; read it with `utils/db-period.ts`.
- **Amounts are gross**, in rupiah, `NUMERIC(18,2)`. Share and net follow from the fiscal rule of the month, unless the file states them.
- **A province has no figures of its own.** It is the sum of its kabupaten/kota, and uploads with an amount for a province are refused.

## Places

| Table | Holds |
| --- | --- |
| `regions` | 38 provinces and 514 kabupaten/kota: BPS code, name, boundary. Loaded from `apps/server/data/regions` at each start |
| `region_aliases` | Other names that files use for a region |
| `reference_data_versions` | Which edition of that data is loaded |

## Figures

| Table or view | Holds |
| --- | --- |
| `revenue_types` | PBB-P2, BPHTB, PKB, BBNKB, and `setoran` for figures without a type |
| `payments` | One amount for each region, month, type and source, with the upload it came from. Amounts from different sources are added up. `published_…` keep the figures that the public sees while a correction waits for approval |
| `revenue_targets` | One target for each region, month and type, from a file or typed in |
| `fiscal_rules` | Which part goes to the province, by type, place and months. A change ends one row and adds the next ([ADR-012](adr/012-fiscal-rules-and-one-revenue-model.md)) |
| `reporting_matrix_notes` | One note for each region and month, such as why it is late |
| `payment_facts` | View: each amount with its share and net, for all and for what is published |
| `target_facts` | View: each target, for all and for what is published |
| `mv_payments_with_cut` | The view `payment_facts` added up by region, month and type. **The app reads revenue from here and from the next one only**, through `services/revenue-read-model.ts` |
| `mv_monthly_figures` | The same for all types together, with the targets beside them |

## From file to publication

| Table or view | Holds |
| --- | --- |
| `uploads` | A file, its state and where it is stored. Equal files have equal hashes; a file that is being worked on or was saved is not taken again |
| `staged_upload_rows` | Each figure of the file as it was read and as people corrected it, with a revision that keeps two people from overwriting each other |
| `upload_validation_findings` | Errors and warnings of a row, each with the revision it is about |
| `upload_rows` | View: the rows that count, with their findings of now |
| `approval_workflows` | `draft` → `under_review` → `approved` → `published`, one for each upload |
| `approval_workflow_events` | Who moved it when |
| `fiscal_period_locks`, `fiscal_period_lock_events` | Months in which nothing may change, and their history |

## People

| Table | Holds |
| --- | --- |
| `users` | Accounts, with a hash of the password and the secret of the authenticator app, encrypted |
| `user_region_scopes` | Regions an account is limited to. No rows means all of them |
| `user_sessions`, `refresh_tokens` | Devices that are signed in, and the tokens that renew them. Hashes only |
| `user_invites`, `password_reset_tokens`, `user_recovery_codes` | Links and codes that work once. Hashes only |
| `user_identities` | Who somebody is at the agency's identity provider |
| `login_attempts` | Recent wrong passwords, to slow down guessing |
| `audit_logs` | Who did what, when and from where |

## Reports, alerts and messages

| Table | Holds |
| --- | --- |
| `report_jobs` | A report that was asked for, its file and its key figures. `scope_region_ids`: the regions in it, so that it disappears for somebody who may no longer see them |
| `report_templates` | Sections, letterhead and signatures |
| `report_schedules` | What is made and sent when, to whom |
| `fiscal_alert_events` | One row for each region, month and category, with who takes care of it |
| `alert_reads` | Who has seen which alert |
| `notifications`, `notification_preferences` | The inbox, and what somebody wants to hear about |
| `outgoing_mails` | Mails that wait, were sent, or could not be |
| `saved_views` | Named filters of the map and the analysis, for oneself or for the team |

## Other systems, and running it

| Table | Holds |
| --- | --- |
| `api_keys` | Keys for the [Integration API](integration-api.md): a hash, regions, an end |
| `webhooks`, `webhook_deliveries` | Addresses that are called after a publication, and each call |
| `backup_runs` | When a backup was made, and whether it worked |
| `_migrations` | Which migrations have run |
| `rankfin_scores`, `rankfin_badges`, `rankfin_earned_badges`, `rankfin_challenges`, `rankfin_hall_of_fame` | Nothing. The league is computed when it is asked for; see the [Roadmap](ROADMAP.md) |

## What the database refuses

- Payments and targets in a locked month, whoever asks.
- Moving an approval to anything but its next step.
- Changing or removing rows of `audit_logs`, `approval_workflow_events` and `fiscal_period_lock_events`. Only the nightly job with
  `AUDIT_RETENTION_DAYS` may remove old entries of the first.
- Two fiscal rules for the same type and place in the same month.
- Two amounts for the same region, month, type and source, two targets for the same region, month and type, and negative ones.
- Anything but reading and writing rows, for `api` and `worker` ([Security](security.md#the-database)).

## Migrations

`apps/server/migrations`, in order, each in one transaction and once. A file that was released never changes. The numbers 015 to 018 were
never used. A new one says in its header how to undo it by hand, must run on an empty and on a full database, and must leave what the
former release needs, so that one can go back.

| No. | Brings |
| --- | --- |
| 001 | Regions, payments and their materialized view |
| 002 | Uploads and reports |
| 003 | Tables for RankFin, never used |
| 004 | The audit trail |
| 005 | Targets |
| 006 | Approval and locked months |
| 007 | Rows that are checked before they are saved, aliases of regions |
| 008 | Filters of reports |
| 009 | Report templates |
| 010 | Who asked for a report |
| 011 | Alerts |
| 012 | Notes on the reporting matrix |
| 013 | Saved views |
| 014 | Accounts limited to regions |
| 019 | Who made a template; names of templates are unique |
| 020 | Official regions, boundaries and codes instead of invented ones |
| 021 | Types of revenue, fiscal rules, and one definition of revenue for all readers |
| 022 | Accounts, sessions, invitations and resets |
| 023 | Voided rules, uploading a saved file again, targets that are published with their file |
| 024 | Who made a link, and which token replaced which |
| 025 | Second factor and recovery codes |
| 026 | Single sign-on |
| 027 | Whether recovery codes were written down |
| 028 | Regions in a report |
| 029 | Histories that cannot be changed |
| 030 | Messages and mails |
| 031 | Report schedules; files go through the API |
| 032 | Alerts that somebody takes care of |
| 033 | Views for the team |
| 034 | Work that failed, to try again |
| 035 | API keys and webhooks |
| 036 | Since when published figures can be read |
| 037 | Backups that were made |
| 038 | Monthly figures of all types together |
| 039 | Refreshing the views as their owner, for the role of `api` and `worker` |
