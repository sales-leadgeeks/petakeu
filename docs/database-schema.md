# Database Schema

Every table, view and rule, written from a migrated database. What they mean is in [Data model](data-model.md). Do not edit this page: after a
new migration, `UPDATE_SCHEMA_DOC=1` with `database-schema.integration.test.ts` writes it again, and CI fails until that is done.

## _migrations

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `name` | text |  |  | primary key |
| `applied_at` | timestamp with time zone |  | `now()` |  |

## alert_reads

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `user_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `alert_id` | uuid |  |  | → fiscal_alert_events(id) ON DELETE CASCADE |
| `read_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `PRIMARY KEY (user_id, alert_id)`

Indexes:

- `alert_reads_alert_idx`: `btree (alert_id)`

## api_keys

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `name` | text |  |  |  |
| `key_hash` | text |  |  | unique |
| `hint` | text |  |  |  |
| `permissions` | text[] |  |  |  |
| `region_ids` | uuid[] |  | `'{}'::uuid[]` |  |
| `requests_per_minute` | integer |  | `120` |  |
| `expires_at` | timestamp with time zone |  |  |  |
| `last_used_at` | timestamp with time zone | yes |  |  |
| `created_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `revoked_by` | text | yes |  |  |
| `revoked_at` | timestamp with time zone | yes |  |  |

Rules:

- `CHECK (((char_length(name) >= 2) AND (char_length(name) <= 80)))`
- `CHECK ((permissions <@ ARRAY['revenue:read'::text, 'targets:read'::text]))`
- `CHECK (((requests_per_minute >= 1) AND (requests_per_minute <= 600)))`

## approval_workflow_events

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `workflow_id` | uuid |  |  | → approval_workflows(id) ON DELETE RESTRICT |
| `event_type` | text |  |  |  |
| `from_status` | text | yes |  |  |
| `to_status` | text |  |  |  |
| `actor_id` | text |  |  |  |
| `actor_role` | text |  |  |  |
| `notes` | text | yes |  |  |
| `metadata` | jsonb |  | `'{}'::jsonb` |  |
| `created_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `CHECK ((actor_role = ANY (ARRAY['public'::text, 'viewer'::text, 'operator'::text, 'admin'::text])))`
- `CHECK ((event_type = ANY (ARRAY['submit'::text, 'review'::text, 'approve'::text, 'publish'::text])))`
- `CHECK (((from_status IS NULL) OR (from_status = ANY (ARRAY['draft'::text, 'under_review'::text, 'approved'::text, 'published'::text]))))`
- `CHECK ((to_status = ANY (ARRAY['draft'::text, 'under_review'::text, 'approved'::text, 'published'::text])))`

Indexes:

- `approval_workflow_events_actor_idx`: `btree (actor_id, created_at DESC)`
- `approval_workflow_events_workflow_idx`: `btree (workflow_id, created_at)`

Triggers:

- `append_only_rows` runs `refuse_audit_change()`
- `append_only_table` runs `refuse_audit_change()`
- `approval_workflow_events_immutable` runs `prevent_approval_event_mutation()`

## approval_workflows

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `upload_id` | uuid |  |  | → uploads(id) ON DELETE RESTRICT |
| `period` | date | yes |  |  |
| `status` | text |  | `'draft'::text` |  |
| `submitted_by` | text | yes |  |  |
| `submitted_at` | timestamp with time zone | yes |  |  |
| `reviewed_by` | text | yes |  |  |
| `reviewed_at` | timestamp with time zone | yes |  |  |
| `review_notes` | text | yes |  |  |
| `review_metadata` | jsonb |  | `'{}'::jsonb` |  |
| `approved_by` | text | yes |  |  |
| `approved_at` | timestamp with time zone | yes |  |  |
| `published_by` | text | yes |  |  |
| `published_at` | timestamp with time zone | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `figures_visible_at` | timestamp with time zone | yes |  |  |

Rules:

- `CHECK (((period IS NULL) OR (period = (date_trunc('month'::text, (period)::timestamp with time zone))::date)))`
- `CHECK ((status = ANY (ARRAY['draft'::text, 'under_review'::text, 'approved'::text, 'published'::text])))`

Indexes:

- `approval_workflows_period_idx`: `btree (period)`
- `approval_workflows_status_idx`: `btree (status)`
- `approval_workflows_upload_idx`: `UNIQUE btree (upload_id)`

Triggers:

- `approval_workflows_fiscal_period_lock` runs `prevent_locked_approval_write()`
- `approval_workflows_status_transition` runs `enforce_approval_status_transition()`

## audit_logs

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `timestamp` | timestamp with time zone |  | `now()` |  |
| `event` | text |  |  |  |
| `request_id` | text | yes |  |  |
| `user_id` | text | yes |  |  |
| `action` | text |  |  |  |
| `resource` | text | yes |  |  |
| `resource_id` | text | yes |  |  |
| `endpoint` | text |  |  |  |
| `method` | text |  |  |  |
| `status_code` | integer | yes |  |  |
| `ip_address` | text | yes |  |  |
| `user_agent` | text | yes |  |  |
| `details` | jsonb | yes |  |  |

Indexes:

- `audit_logs_event_idx`: `btree (event)`
- `audit_logs_resource_idx`: `btree (resource, resource_id)`
- `audit_logs_timestamp_idx`: `btree ("timestamp" DESC)`
- `audit_logs_user_id_idx`: `btree (user_id)`

Triggers:

- `append_only_rows` runs `refuse_audit_change()`
- `append_only_table` runs `refuse_audit_change()`

## backup_runs

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | bigint |  |  | primary key |
| `finished_at` | timestamp with time zone |  | `now()` |  |
| `ok` | boolean |  |  |  |
| `detail` | text |  | `''::text` |  |

Indexes:

- `backup_runs_ok_idx`: `btree (finished_at DESC) WHERE ok`

## fiscal_alert_events

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `period` | date |  |  |  |
| `category` | text |  |  |  |
| `irf` | numeric(5,2) |  |  |  |
| `reasons` | jsonb |  | `'[]'::jsonb` |  |
| `channels` | text[] |  | `ARRAY[]::text[]` |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `status` | text |  | `'open'::text` |  |
| `status_note` | text | yes |  |  |
| `status_changed_by` | text | yes |  |  |
| `status_changed_at` | timestamp with time zone | yes |  |  |
| `assigned_to` | uuid | yes |  | → users(id) ON DELETE SET NULL |
| `digested_at` | timestamp with time zone | yes |  |  |

Rules:

- `CHECK ((category = ANY (ARRAY['red'::text, 'orange'::text])))`
- `CHECK ((period = (date_trunc('month'::text, (period)::timestamp with time zone))::date))`
- `UNIQUE (region_id, period, category)`
- `CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'closed'::text])))`
- `CHECK ((char_length(status_note) <= 500))`

Indexes:

- `fiscal_alert_events_assigned_idx`: `btree (assigned_to) WHERE (assigned_to IS NOT NULL)`
- `fiscal_alert_events_created_idx`: `btree (created_at DESC)`
- `fiscal_alert_events_status_idx`: `btree (status, created_at DESC)`
- `fiscal_alert_events_undigested_idx`: `btree (created_at) WHERE (digested_at IS NULL)`
- `fiscal_alert_events_unsent_idx`: `btree (period) WHERE (NOT ('email'::text = ANY (channels)))`

## fiscal_period_lock_events

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `period` | date |  |  |  |
| `event_type` | text |  |  |  |
| `actor_id` | text |  |  |  |
| `reason` | text | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `CHECK ((event_type = ANY (ARRAY['locked'::text, 'unlocked'::text])))`
- `CHECK ((period = (date_trunc('month'::text, (period)::timestamp with time zone))::date))`

Indexes:

- `fiscal_period_lock_events_period_idx`: `btree (period, created_at DESC)`

Triggers:

- `append_only_rows` runs `refuse_audit_change()`
- `append_only_table` runs `refuse_audit_change()`
- `fiscal_period_lock_events_immutable` runs `prevent_approval_event_mutation()`

## fiscal_period_locks

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `period` | date |  |  | primary key |
| `locked_at` | timestamp with time zone |  | `now()` |  |
| `locked_by` | text |  |  |  |
| `reason` | text | yes |  |  |

Rules:

- `CHECK ((period = (date_trunc('month'::text, (period)::timestamp with time zone))::date))`

Indexes:

- `fiscal_period_locks_locked_at_idx`: `btree (locked_at DESC)`

## fiscal_rules

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `revenue_type` | text | yes |  | → revenue_types(code) |
| `region_id` | uuid | yes |  | → regions(id) ON DELETE RESTRICT |
| `rate` | numeric(6,5) |  |  |  |
| `effective_from` | date |  |  |  |
| `effective_to` | date | yes |  |  |
| `version` | integer |  |  |  |
| `reason` | text |  |  |  |
| `created_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `ended_by` | text | yes |  |  |
| `ended_at` | timestamp with time zone | yes |  |  |
| `end_reason` | text | yes |  |  |
| `voided` | boolean |  | `false` |  |

Rules:

- `CHECK ((effective_from = (date_trunc('month'::text, (effective_from)::timestamp with time zone))::date))`
- `CHECK ((effective_to = (date_trunc('month'::text, (effective_to)::timestamp with time zone))::date))`
- `CHECK (((char_length(end_reason) >= 5) AND (char_length(end_reason) <= 500)))`
- `EXCLUDE USING gist (COALESCE(revenue_type, '*'::text) WITH =, COALESCE(region_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =, daterange(effective_from, ((effective_to + '1 mon'::interval))::date, '[)'::text) WITH &&) WHERE ((NOT voided))`
- `CHECK (((effective_to IS NULL) OR (effective_to >= effective_from)))`
- `CHECK (((rate >= (0)::numeric) AND (rate <= (1)::numeric)))`
- `CHECK (((char_length(reason) >= 5) AND (char_length(reason) <= 500)))`
- `CHECK ((version > 0))`

## login_attempts

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `email_hash` | text |  |  | primary key |
| `failures` | integer |  | `0` |  |
| `last_failed_at` | timestamp with time zone |  | `now()` |  |
| `locked_until` | timestamp with time zone | yes |  |  |

## mv_monthly_figures

Materialized view.

| Column | Type |
| --- | --- |
| `region_id` | uuid |
| `period` | date |
| `gross_amount` | numeric |
| `share_amount` | numeric |
| `net_amount` | numeric |
| `is_published` | boolean |
| `types` | text |
| `public_gross_amount` | numeric |
| `public_share_amount` | numeric |
| `public_net_amount` | numeric |
| `public_is_published` | boolean |
| `public_types` | text |
| `target` | numeric |
| `targeted_gross` | numeric |
| `public_target` | numeric |
| `public_targeted_gross` | numeric |

Indexes:

- `mv_monthly_figures_idx`: `UNIQUE btree (region_id, period)`
- `mv_monthly_figures_period_idx`: `btree (period)`

## mv_payments_with_cut

Materialized view.

| Column | Type |
| --- | --- |
| `region_id` | uuid |
| `period` | date |
| `revenue_type` | text |
| `is_published` | boolean |
| `gross_amount` | numeric |
| `share_amount` | numeric |
| `net_amount` | numeric |
| `public_gross_amount` | numeric |
| `public_share_amount` | numeric |
| `public_net_amount` | numeric |

Indexes:

- `mv_payments_with_cut_idx`: `UNIQUE btree (region_id, period, revenue_type)`
- `mv_payments_with_cut_period_idx`: `btree (period)`

## notification_preferences

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `user_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `kind` | text |  |  |  |
| `in_app` | boolean |  |  |  |
| `email` | boolean |  |  |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `PRIMARY KEY (user_id, kind)`

## notifications

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `user_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `kind` | text |  |  |  |
| `title` | text |  |  |  |
| `body` | text |  | `''::text` |  |
| `link` | text | yes |  |  |
| `dedupe_key` | text | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `read_at` | timestamp with time zone | yes |  |  |

Rules:

- `CHECK ((link ~ '^/[^/]'::text))`
- `CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))`

Indexes:

- `notifications_dedupe_idx`: `UNIQUE btree (user_id, dedupe_key) WHERE (dedupe_key IS NOT NULL)`
- `notifications_unread_idx`: `btree (user_id) WHERE (read_at IS NULL)`
- `notifications_user_idx`: `btree (user_id, created_at DESC, id)`

## outgoing_mails

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `kind` | text |  |  |  |
| `dedupe_key` | text | yes |  | unique |
| `recipient` | text |  |  |  |
| `subject` | text |  |  |  |
| `paragraphs` | text[] |  |  |  |
| `link_label` | text | yes |  |  |
| `link` | text | yes |  |  |
| `report_id` | uuid | yes |  | → report_jobs(id) ON DELETE SET NULL |
| `status` | text |  | `'waiting'::text` |  |
| `attempts` | integer |  | `0` |  |
| `next_attempt_at` | timestamp with time zone |  | `now()` |  |
| `claimed_at` | timestamp with time zone | yes |  |  |
| `sent_at` | timestamp with time zone | yes |  |  |
| `last_error` | text | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `user_id` | uuid | yes |  | → users(id) ON DELETE CASCADE |

Rules:

- `CHECK ((link ~ '^/[^/]'::text))`
- `CHECK ((status = ANY (ARRAY['waiting'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'unknown'::text, 'dismissed'::text])))`

Indexes:

- `outgoing_mails_created_idx`: `btree (created_at)`
- `outgoing_mails_due_idx`: `btree (next_attempt_at) WHERE (status = ANY (ARRAY['waiting'::text, 'sending'::text]))`
- `outgoing_mails_report_idx`: `btree (report_id) WHERE (report_id IS NOT NULL)`
- `outgoing_mails_undelivered_idx`: `btree (created_at) WHERE (status = ANY (ARRAY['failed'::text, 'unknown'::text]))`

## password_reset_tokens

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `token_hash` | text |  |  | primary key |
| `user_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `expires_at` | timestamp with time zone |  |  |  |
| `used_at` | timestamp with time zone | yes |  |  |
| `created_by` | text | yes |  |  |

Indexes:

- `password_reset_tokens_user_idx`: `btree (user_id)`

## payment_facts

View.

| Column | Type |
| --- | --- |
| `payment_id` | uuid |
| `region_id` | uuid |
| `period` | date |
| `revenue_type` | text |
| `source` | text |
| `upload_id` | uuid |
| `gross_amount` | numeric(18,2) |
| `share_amount` | numeric(18,2) |
| `net_amount` | numeric(18,2) |
| `is_published` | boolean |
| `public_gross_amount` | numeric(18,2) |
| `public_share_amount` | numeric(18,2) |
| `public_net_amount` | numeric(18,2) |

## payments

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  |  | primary key |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `period` | date |  |  |  |
| `amount` | numeric(18,2) |  |  |  |
| `source` | text |  |  |  |
| `meta` | jsonb |  | `'{}'::jsonb` |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `gross_amount` | numeric(18,2) |  |  |  |
| `share_amount` | numeric(18,2) |  |  |  |
| `net_amount` | numeric(18,2) |  |  |  |
| `target_amount` | numeric(18,2) | yes |  |  |
| `upload_id` | uuid | yes |  | → uploads(id) ON DELETE SET NULL |
| `revenue_type` | text |  | `'setoran'::text` | → revenue_types(code) |
| `fiscal_rule_id` | uuid | yes |  | → fiscal_rules(id) |
| `published_gross_amount` | numeric(18,2) | yes |  |  |
| `published_share_amount` | numeric(18,2) | yes |  |  |
| `published_net_amount` | numeric(18,2) | yes |  |  |

Rules:

- `CHECK ((amount >= (0)::numeric))`
- `CHECK ((gross_amount >= (0)::numeric))`
- `CHECK ((net_amount >= (0)::numeric))`
- `CHECK ((share_amount >= (0)::numeric))`
- `CHECK (((target_amount IS NULL) OR (target_amount >= (0)::numeric)))`

Indexes:

- `payments_identity_idx`: `UNIQUE btree (region_id, period, revenue_type, source)`
- `payments_period_idx`: `btree (period)`
- `payments_upload_idx`: `btree (upload_id)`
- `payments_warnings_idx`: `btree (period, region_id) WHERE ((jsonb_typeof((meta -> 'validationWarnings'::text)) = 'array'::text) AND ((meta -> 'validationWarnings'::text) <> '[]'::jsonb))`

Triggers:

- `payments_fiscal_period_lock` runs `prevent_locked_payment_write()`

## rankfin_badges

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | integer |  | `nextval('rankfin_badges_id_seq'::regclass)` | primary key |
| `code` | text |  |  | unique |
| `name` | text |  |  |  |
| `criteria` | text |  |  |  |
| `description` | text | yes |  |  |
| `image_url` | text | yes |  |  |

## rankfin_challenges

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | integer |  | `nextval('rankfin_challenges_id_seq'::regclass)` | primary key |
| `name` | text |  |  |  |
| `description` | text | yes |  |  |
| `period` | date |  |  |  |
| `winner_region_id` | uuid | yes |  | → regions(id) |
| `status` | text | yes | `'active'::text` |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

## rankfin_earned_badges

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `badge_id` | integer | yes |  | → rankfin_badges(id) |
| `period` | date |  |  |  |
| `earned_at` | timestamp with time zone | yes | `now()` |  |

Rules:

- `UNIQUE (region_id, badge_id, period)`

Indexes:

- `rankfin_earned_badges_region_period_idx`: `btree (region_id, period)`

## rankfin_hall_of_fame

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | integer |  | `nextval('rankfin_hall_of_fame_id_seq'::regclass)` | primary key |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `period` | date |  |  |  |
| `rank` | integer |  |  |  |
| `score` | numeric(5,2) |  |  |  |
| `tier` | text | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Indexes:

- `rankfin_hall_of_fame_period_idx`: `btree (period)`

## rankfin_scores

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `period` | date |  |  |  |
| `score` | numeric(5,2) |  |  |  |
| `tier` | text | yes |  |  |
| `created_at` | timestamp with time zone | yes | `now()` |  |

Rules:

- `CHECK (((score >= (0)::numeric) AND (score <= (1000)::numeric)))`
- `CHECK ((tier = ANY (ARRAY['gold'::text, 'silver'::text, 'bronze'::text])))`

Indexes:

- `rankfin_scores_period_idx`: `btree (period)`
- `rankfin_scores_region_period_idx`: `btree (region_id, period)`

## reference_data_versions

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `name` | text |  |  | primary key |
| `version` | text |  |  |  |
| `applied_at` | timestamp with time zone |  | `now()` |  |

## refresh_tokens

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `token_hash` | text |  |  | primary key |
| `session_id` | uuid |  |  | → user_sessions(id) ON DELETE CASCADE |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `used_at` | timestamp with time zone | yes |  |  |
| `parent_hash` | text | yes |  |  |

Indexes:

- `refresh_tokens_parent_idx`: `btree (parent_hash) WHERE (parent_hash IS NOT NULL)`
- `refresh_tokens_session_idx`: `btree (session_id)`

## region_aliases

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `alias` | text |  |  |  |
| `normalized_alias` | text |  |  |  |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `level` | smallint |  |  |  |
| `parent_id` | uuid | yes |  | → regions(id) ON DELETE CASCADE |
| `active` | boolean |  | `true` |  |
| `created_by` | text |  |  |  |
| `updated_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `CHECK (((level >= 1) AND (level <= 4)))`

Indexes:

- `region_aliases_lookup_idx`: `btree (normalized_alias, level, parent_id) WHERE active`
- `region_aliases_region_idx`: `btree (region_id)`
- `region_aliases_scope_idx`: `UNIQUE btree (normalized_alias, level, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active`

## regions

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  |  | primary key |
| `code_bps` | text |  |  | unique |
| `name` | text |  |  |  |
| `level` | smallint |  |  |  |
| `parent_id` | uuid | yes |  | → regions(id) ON DELETE SET NULL |
| `geom` | geometry(MultiPolygon,4326) |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `code_kemendagri` | text | yes |  |  |

Rules:

- `CHECK (((level >= 1) AND (level <= 4)))`

Indexes:

- `regions_code_kemendagri_idx`: `UNIQUE btree (code_kemendagri)`
- `regions_geom_idx`: `gist (geom)`
- `regions_level_idx`: `btree (level)`
- `regions_parent_idx`: `btree (parent_id)`

## report_jobs

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `period` | text |  |  |  |
| `region_ids` | text[] |  |  |  |
| `format` | text |  |  |  |
| `status` | text |  | `'queued'::text` |  |
| `download_url` | text | yes |  |  |
| `error` | text | yes |  |  |
| `summary` | jsonb | yes |  |  |
| `requested_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `expires_at` | timestamp with time zone |  | `(now() + '24:00:00'::interval)` |  |
| `period_from` | text | yes |  |  |
| `period_to` | text | yes |  |  |
| `province_ids` | text[] |  | `ARRAY[]::text[]` |  |
| `ranking_criterion` | text |  | `'total'::text` |  |
| `amount_basis` | text |  | `'gross'::text` |  |
| `report_type` | text |  | `'full'::text` |  |
| `template_id` | uuid | yes |  | → report_templates(id) ON DELETE SET NULL |
| `requested_by` | text | yes |  |  |
| `revenue_types` | text[] |  | `ARRAY[]::text[]` |  |
| `scope_region_ids` | uuid[] | yes |  |  |
| `file_key` | text | yes |  |  |
| `branding` | jsonb | yes |  |  |
| `schedule_id` | uuid | yes |  | → report_schedules(id) ON DELETE SET NULL |
| `scheduled_for` | timestamp with time zone | yes |  |  |
| `system_failure` | text | yes |  |  |
| `requeues` | integer |  | `0` |  |

Rules:

- `CHECK ((amount_basis = ANY (ARRAY['gross'::text, 'share'::text, 'net'::text])))`
- `CHECK ((format = ANY (ARRAY['pdf'::text, 'excel'::text])))`
- `CHECK ((period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text))`
- `CHECK ((ranking_criterion = ANY (ARRAY['total'::text, 'average_monthly'::text, 'target_achievement'::text, 'growth'::text, 'surplus'::text, 'deficit'::text])))`
- `CHECK ((report_type = ANY (ARRAY['full'::text, 'executive-summary'::text, 'rankings'::text, 'monthly-breakdown'::text, 'target-achievement'::text, 'missing-data'::text])))`
- `CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'completed'::text, 'failed'::text])))`

Indexes:

- `report_jobs_files_idx`: `btree (expires_at) WHERE (file_key IS NOT NULL)`
- `report_jobs_requested_at_idx`: `btree (requested_at DESC)`
- `report_jobs_requested_by_idx`: `btree (requested_by, requested_at DESC)`
- `report_jobs_schedule_idx`: `btree (schedule_id, requested_at DESC) WHERE (schedule_id IS NOT NULL)`
- `report_jobs_status_idx`: `btree (status)`
- `report_jobs_system_failure_idx`: `btree (updated_at) WHERE (system_failure IS NOT NULL)`
- `report_jobs_unfinished_idx`: `btree (updated_at) WHERE (status = ANY (ARRAY['queued'::text, 'processing'::text]))`

## report_schedules

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `owner_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `name` | text |  |  |  |
| `cadence` | text |  |  |  |
| `day` | smallint |  |  |  |
| `time_of_day` | time without time zone |  |  |  |
| `timezone` | text |  |  |  |
| `recipients` | text[] |  |  |  |
| `format` | text |  |  |  |
| `region_ids` | uuid[] |  | `ARRAY[]::uuid[]` |  |
| `province_ids` | uuid[] |  | `ARRAY[]::uuid[]` |  |
| `revenue_types` | text[] |  | `ARRAY[]::text[]` |  |
| `ranking_criterion` | text |  | `'total'::text` |  |
| `amount_basis` | text |  | `'gross'::text` |  |
| `report_type` | text |  | `'full'::text` |  |
| `template_id` | uuid | yes |  | → report_templates(id) ON DELETE SET NULL |
| `enabled` | boolean |  | `true` |  |
| `next_run_at` | timestamp with time zone |  |  |  |
| `last_run_at` | timestamp with time zone | yes |  |  |
| `last_status` | text | yes |  |  |
| `last_error` | text | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `retry_at` | timestamp with time zone | yes |  |  |

Rules:

- `CHECK ((cadence = ANY (ARRAY['weekly'::text, 'monthly'::text])))`
- `CHECK ((((cadence = 'weekly'::text) AND ((day >= 1) AND (day <= 7))) OR ((cadence = 'monthly'::text) AND ((day >= 1) AND (day <= 31)))))`
- `CHECK ((format = ANY (ARRAY['pdf'::text, 'excel'::text])))`
- `CHECK ((last_status = ANY (ARRAY['running'::text, 'sent'::text, 'failed'::text])))`
- `CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 120)))`
- `CHECK (((cardinality(recipients) >= 1) AND (cardinality(recipients) <= 20)))`
- `CHECK ((timezone = ANY (ARRAY['Asia/Jakarta'::text, 'Asia/Makassar'::text, 'Asia/Jayapura'::text])))`

Indexes:

- `report_schedules_due_idx`: `btree (next_run_at) WHERE enabled`
- `report_schedules_owner_idx`: `btree (owner_id, name)`

## report_templates

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `name` | text |  |  |  |
| `description` | text | yes |  |  |
| `layout_config` | jsonb |  | `'[]'::jsonb` |  |
| `branding_config` | jsonb |  | `'{}'::jsonb` |  |
| `is_default` | boolean |  | `false` |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `created_by` | text | yes |  |  |
| `updated_by` | text | yes |  |  |

Indexes:

- `report_templates_created_at_idx`: `btree (created_at DESC)`
- `report_templates_default_idx`: `UNIQUE btree (is_default) WHERE (is_default = true)`
- `report_templates_name_lower_idx`: `UNIQUE btree (lower(name))`

## reporting_matrix_notes

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `period` | date |  |  |  |
| `note` | text |  |  |  |
| `created_by` | text |  |  |  |
| `updated_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `CHECK (((char_length(note) >= 1) AND (char_length(note) <= 2000)))`
- `CHECK ((period = (date_trunc('month'::text, (period)::timestamp with time zone))::date))`
- `UNIQUE (region_id, period)`

## revenue_targets

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `region_id` | uuid |  |  | → regions(id) ON DELETE CASCADE |
| `period` | date |  |  |  |
| `target` | numeric(18,2) |  |  |  |
| `created_by` | text |  |  |  |
| `updated_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `revenue_type` | text |  | `'setoran'::text` | → revenue_types(code) |
| `upload_id` | uuid | yes |  | → uploads(id) ON DELETE SET NULL |
| `published_target` | numeric(18,2) | yes |  |  |

Rules:

- `CHECK ((period = (date_trunc('month'::text, (period)::timestamp with time zone))::date))`
- `CHECK ((target >= (0)::numeric))`

Indexes:

- `revenue_targets_identity_idx`: `UNIQUE btree (region_id, period, revenue_type)`
- `revenue_targets_period_idx`: `btree (period)`
- `revenue_targets_region_period_idx`: `btree (region_id, period)`

Triggers:

- `revenue_targets_fiscal_period_lock` runs `prevent_locked_target_write()`

## revenue_types

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `code` | text |  |  | primary key |
| `name` | text |  |  | unique |
| `sort_order` | smallint |  |  |  |

Rules:

- `CHECK ((code ~ '^[a-z][a-z0-9_]*$'::text))`

## saved_views

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `user_sub` | text |  |  |  |
| `page` | text |  |  |  |
| `name` | text |  |  |  |
| `params` | jsonb |  | `'{}'::jsonb` |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `visibility` | text |  | `'private'::text` |  |

Rules:

- `CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80)))`
- `CHECK ((page = ANY (ARRAY['map'::text, 'analytics'::text])))`
- `UNIQUE (user_sub, page, name)`
- `CHECK ((visibility = ANY (ARRAY['private'::text, 'team'::text])))`

Indexes:

- `saved_views_team_idx`: `btree (page, name) WHERE (visibility = 'team'::text)`

## staged_upload_rows

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `upload_id` | uuid |  |  | → uploads(id) ON DELETE CASCADE |
| `row_number` | integer |  |  |  |
| `revision` | integer |  | `1` |  |
| `raw_values` | jsonb |  | `'{}'::jsonb` |  |
| `province_raw` | text | yes |  |  |
| `region_raw` | text | yes |  |  |
| `code_bps_raw` | text | yes |  |  |
| `source_raw` | text | yes |  |  |
| `region_id` | uuid | yes |  | → regions(id) ON DELETE SET NULL |
| `region_level` | smallint | yes |  |  |
| `region_code` | text | yes |  |  |
| `region_name` | text | yes |  |  |
| `province_region_id` | uuid | yes |  | → regions(id) ON DELETE SET NULL |
| `period` | date | yes |  |  |
| `gross_amount` | numeric(18,2) | yes |  |  |
| `share_amount` | numeric(18,2) | yes |  |  |
| `net_amount` | numeric(18,2) | yes |  |  |
| `target_amount` | numeric(18,2) | yes |  |  |
| `status` | text |  | `'invalid'::text` |  |
| `error_count` | integer |  | `0` |  |
| `warning_count` | integer |  | `0` |  |
| `acknowledged_warning_ids` | uuid[] |  | `ARRAY[]::uuid[]` |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `revenue_type` | text | yes |  | → revenue_types(code) |
| `fiscal_rule_id` | uuid | yes |  | → fiscal_rules(id) |
| `input` | jsonb | yes |  |  |
| `excluded` | boolean |  | `false` |  |
| `unchanged` | boolean |  | `false` |  |

Rules:

- `CHECK ((revision > 0))`
- `CHECK ((row_number > 0))`
- `CHECK ((status = ANY (ARRAY['valid'::text, 'invalid'::text, 'pending'::text])))`
- `UNIQUE (upload_id, row_number)`

Indexes:

- `staged_upload_rows_region_period_idx`: `btree (region_id, period)`
- `staged_upload_rows_upload_idx`: `btree (upload_id, row_number)`

## target_facts

View.

| Column | Type |
| --- | --- |
| `region_id` | uuid |
| `period` | date |
| `revenue_type` | text |
| `target` | numeric(18,2) |
| `public_target` | numeric(18,2) |

## upload_rows

View.

| Column | Type |
| --- | --- |
| `id` | uuid |
| `upload_id` | uuid |
| `row_number` | integer |
| `revision` | integer |
| `raw_values` | jsonb |
| `province_raw` | text |
| `region_raw` | text |
| `code_bps_raw` | text |
| `source_raw` | text |
| `region_id` | uuid |
| `region_level` | smallint |
| `region_code` | text |
| `region_name` | text |
| `province_region_id` | uuid |
| `period` | date |
| `gross_amount` | numeric(18,2) |
| `share_amount` | numeric(18,2) |
| `net_amount` | numeric(18,2) |
| `target_amount` | numeric(18,2) |
| `status` | text |
| `error_count` | integer |
| `warning_count` | integer |
| `acknowledged_warning_ids` | uuid[] |
| `created_at` | timestamp with time zone |
| `updated_at` | timestamp with time zone |
| `revenue_type` | text |
| `fiscal_rule_id` | uuid |
| `input` | jsonb |
| `excluded` | boolean |
| `unchanged` | boolean |

## upload_validation_findings

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `upload_id` | uuid |  |  | → uploads(id) ON DELETE RESTRICT |
| `staged_row_id` | uuid |  |  | → staged_upload_rows(id) ON DELETE RESTRICT |
| `revision` | integer |  |  |  |
| `severity` | text |  |  |  |
| `code` | text |  |  |  |
| `column_name` | text | yes |  |  |
| `message` | text |  |  |  |
| `details` | jsonb |  | `'{}'::jsonb` |  |
| `created_by` | text | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `CHECK ((revision > 0))`
- `CHECK ((severity = ANY (ARRAY['error'::text, 'warning'::text])))`

Indexes:

- `upload_validation_findings_row_idx`: `btree (staged_row_id, revision, created_at)`
- `upload_validation_findings_upload_idx`: `btree (upload_id, severity)`

Triggers:

- `upload_validation_findings_immutable` runs `prevent_upload_validation_finding_mutation()`

## uploads

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `filename` | text |  |  |  |
| `mimetype` | text |  |  |  |
| `size_bytes` | integer |  |  |  |
| `hash` | text |  |  |  |
| `status` | text |  | `'queued'::text` |  |
| `storage_path` | text | yes |  |  |
| `file_url` | text | yes |  |  |
| `error_count` | integer |  | `0` |  |
| `errors` | jsonb |  | `'[]'::jsonb` |  |
| `summary` | jsonb | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `created_by` | text | yes |  |  |
| `confirmed_by` | text | yes |  |  |
| `confirmed_at` | timestamp with time zone | yes |  |  |
| `cancelled_by` | text | yes |  |  |
| `cancelled_at` | timestamp with time zone | yes |  |  |
| `committed_at` | timestamp with time zone | yes |  |  |
| `row_count` | integer |  | `0` |  |
| `valid_row_count` | integer |  | `0` |  |
| `warning_count` | integer |  | `0` |  |
| `system_failure` | text | yes |  |  |
| `requeues` | integer |  | `0` |  |

Rules:

- `CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'parsing'::text, 'parsed'::text, 'awaiting_confirmation'::text, 'committing'::text, 'persisted'::text, 'failed'::text, 'cancelled'::text])))`

Indexes:

- `uploads_created_at_idx`: `btree (created_at DESC)`
- `uploads_hash_in_progress_idx`: `UNIQUE btree (hash) WHERE (status <> ALL (ARRAY['failed'::text, 'cancelled'::text, 'persisted'::text]))`
- `uploads_status_idx`: `btree (status)`
- `uploads_system_failure_idx`: `btree (updated_at) WHERE (system_failure IS NOT NULL)`

## user_identities

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `issuer` | text |  |  |  |
| `subject` | text |  |  |  |
| `user_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `last_used_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `PRIMARY KEY (issuer, subject)`
- `UNIQUE (user_id, issuer)`

## user_invites

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `token_hash` | text |  |  | unique |
| `email` | text |  |  |  |
| `name` | text |  |  |  |
| `role` | text |  |  |  |
| `region_ids` | uuid[] |  | `'{}'::uuid[]` |  |
| `created_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `expires_at` | timestamp with time zone |  |  |  |
| `accepted_at` | timestamp with time zone | yes |  |  |
| `revoked_at` | timestamp with time zone | yes |  |  |

Rules:

- `CHECK ((email = lower(email)))`
- `CHECK ((btrim(name) <> ''::text))`
- `CHECK ((role = ANY (ARRAY['viewer'::text, 'operator'::text, 'admin'::text])))`

Indexes:

- `user_invites_open_email_idx`: `UNIQUE btree (email) WHERE ((accepted_at IS NULL) AND (revoked_at IS NULL))`

## user_recovery_codes

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `user_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `code_hash` | text |  |  |  |
| `used_at` | timestamp with time zone | yes |  |  |

Rules:

- `PRIMARY KEY (user_id, code_hash)`

## user_region_scopes

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `user_sub` | text |  |  |  |
| `region_id` | uuid |  |  | → regions(id) ON DELETE RESTRICT |
| `created_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `PRIMARY KEY (user_sub, region_id)`

Indexes:

- `user_region_scopes_region_idx`: `btree (region_id)`

## user_sessions

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `user_id` | uuid |  |  | → users(id) ON DELETE CASCADE |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `last_used_at` | timestamp with time zone |  | `now()` |  |
| `expires_at` | timestamp with time zone |  |  |  |
| `revoked_at` | timestamp with time zone | yes |  |  |
| `ip_address` | text | yes |  |  |
| `user_agent` | text | yes |  |  |
| `second_factor` | boolean |  | `false` |  |
| `ends_at` | timestamp with time zone | yes |  |  |

Indexes:

- `user_sessions_user_idx`: `btree (user_id) WHERE (revoked_at IS NULL)`

## users

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `email` | text |  |  |  |
| `name` | text |  |  |  |
| `role` | text |  |  |  |
| `password_hash` | text | yes |  |  |
| `password_changed_at` | timestamp with time zone | yes |  |  |
| `last_login_at` | timestamp with time zone | yes |  |  |
| `disabled_at` | timestamp with time zone | yes |  |  |
| `created_by` | text | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |
| `updated_at` | timestamp with time zone |  | `now()` |  |
| `totp_secret` | text | yes |  |  |
| `totp_enabled_at` | timestamp with time zone | yes |  |  |
| `totp_last_step` | bigint | yes |  |  |
| `recovery_codes_kept_at` | timestamp with time zone | yes |  |  |

Rules:

- `CHECK ((email = lower(email)))`
- `CHECK ((btrim(name) <> ''::text))`
- `CHECK ((role = ANY (ARRAY['viewer'::text, 'operator'::text, 'admin'::text])))`

Indexes:

- `users_email_idx`: `UNIQUE btree (email)`

## webhook_deliveries

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `webhook_id` | uuid |  |  | → webhooks(id) ON DELETE CASCADE |
| `type` | text |  |  |  |
| `payload` | jsonb |  |  |  |
| `status` | text |  | `'waiting'::text` |  |
| `attempts` | integer |  | `0` |  |
| `next_attempt_at` | timestamp with time zone |  | `now()` |  |
| `claimed_at` | timestamp with time zone | yes |  |  |
| `delivered_at` | timestamp with time zone | yes |  |  |
| `last_result` | text | yes |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `CHECK ((status = ANY (ARRAY['waiting'::text, 'sending'::text, 'delivered'::text, 'failed'::text, 'dismissed'::text])))`

Indexes:

- `webhook_deliveries_due_idx`: `btree (next_attempt_at) WHERE (status = ANY (ARRAY['waiting'::text, 'sending'::text]))`
- `webhook_deliveries_webhook_idx`: `btree (webhook_id, created_at DESC)`

## webhooks

| Column | Type | Null | Default | |
| --- | --- | --- | --- | --- |
| `id` | uuid |  | `gen_random_uuid()` | primary key |
| `name` | text |  |  |  |
| `url` | text |  |  |  |
| `secret` | text |  |  |  |
| `created_by` | text |  |  |  |
| `created_at` | timestamp with time zone |  | `now()` |  |

Rules:

- `CHECK (((char_length(name) >= 2) AND (char_length(name) <= 80)))`
- `CHECK ((char_length(url) <= 2000))`
