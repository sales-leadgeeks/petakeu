# Errors, Logs and Monitoring

## Errors

Every error of the API has the same form, with a message in Indonesian that people can act on:

```json
{ "error": "Periode 2026-05 dikunci", "details": { "code": "PERIOD_LOCKED" } }
```

- Services throw `AppError(message, status, details)`. `utils/error-handler.ts` turns it into the answer. It also translates mistakes that only the body parser or the database notices.
- When the database, Redis or the storage is away the answer is a 503 with `Retry-After` and the code `UNAVAILABLE`. The web app then shows the figures it has kept on the device, and says from when they are.
- Anything else is a mistake of ours: the answer is a 500 without details, and the log has the cause.
- `details.code` is for programs. The web app uses `NOT_SIGNED_IN`, `REGION_SCOPE`, `RATE_LIMITED` and a few more.

In the web app `ApiHttpError` carries the same message to the page. A page that breaks is caught by `ErrorBoundary`: the rest of the app stays, and people are told what they can do.

### Errors in browsers

The built web app reports its own mistakes to `POST /api/client-errors`: message, stack, path without query, and release. Each message once per visit, ten at most, and 20 per address in ten minutes. The server takes out e-mail addresses, tokens, keys, ids and long numbers before it writes the rest to the log as `client_error`, without who it was. What the page explains itself, such as a lost connection, is not reported.

## Logs

Every process writes one JSON object per line. `docker compose -f docker-compose.prod.yml logs api` shows them; Docker keeps 50 MB per container.

| Field | |
|---|---|
| `level` | `info`, `warn`, `error`, `fatal`. `LOG_LEVEL` sets the least that is written |
| `request_id` | The same in all lines of a request, and in the answer as `X-Request-Id` |
| `trace_id` | With tracing: the way to the trace |
| `user_id`, `period`, `region_code`, `duration_ms` | Where they are known |

Requests are logged with method, address and status. Headers are not, because they carry tokens and addresses of visitors. Health checks are left out.

What people did is in the audit trail, not in the log. See [Security](security.md#audit-trail).

## Health

| Address | Says |
|---|---|
| `/live` | The process runs |
| `/ready` | It can work: the database answers |
| `/healthz` | `healthy`; `degraded`, still with status 200, while a Redis, the storage or the workers are away and part of the work waits; or `unhealthy` with 503 when the database is. The only one that Caddy passes on |
| `/api/meta/health` | The same for each part, for people who are signed in. The app shows it in the sidebar |

A worker answers the same addresses on its own port, inside the network.

## Monitoring

Prometheus, Alertmanager, Grafana, Loki and Tempo are part of the production stack, and off unless you want them. They need about 2 GB of memory. In `.env`:

```bash
printf 'COMPOSE_PROFILES=monitoring\nOTEL_EXPORTER_OTLP_ENDPOINT=http://tempo:4318\nALERT_EMAIL_TO=it@example.go.id\n' >> .env
```

```bash
docker compose -f docker-compose.prod.yml up -d --wait
```

Grafana listens on port 3000 of the server itself only. Open it through SSH, with the user `admin` and the password in `secrets/grafana_password`:

```bash
ssh -L 3000:127.0.0.1:3000 petakeu.example.go.id
```

The dashboard shows dependencies, queues, backups, slow addresses, the server, and warnings from all logs. A line of the log leads to its trace, and a trace to its lines.

### Alerts

They go by e-mail to `ALERT_EMAIL_TO`, through the mail server of Petakeu. Each names a [runbook](runbooks/README.md).

| Alert | When |
|---|---|
| `PetakeuDown` | No `api` has answered for 2 minutes |
| `PetakeuNoWorker` | Nobody has taken jobs for 5 minutes |
| `PetakeuDependencyDown` | The database, one of the two Redis servers or the storage has been away for 3 minutes |
| `PetakeuManyErrors` | More than 5% of the requests fail |
| `PetakeuSlow` | One request in twenty takes longer than 2 seconds |
| `PetakeuQueueStuck` | A job has been waiting for 15 minutes |
| `PetakeuFailedWork` | Something is on `/admin/failed-work` for half an hour |
| `PetakeuBackupTooOld`, `PetakeuNeverBackedUp` | The last good backup is older than 26 hours, or there has been none in that time |
| `PetakeuPagesBreak` | More than 20 reports from browsers in half an hour |
| `ServerDiskAlmostFull`, `ServerMemoryLow` | Less than 15% or 10% free |

See once that they arrive. This one is about nothing, and ends by itself after five minutes:

```bash
docker compose -f docker-compose.prod.yml exec alertmanager amtool --alertmanager.url=http://127.0.0.1:9093 alert add PetakeuTest severity=critical --annotation='summary="This is only a test"'
```

The server that is watched also does the watching. When it is gone, nobody sends mail. An uptime check from outside on `https://<site>/healthz` covers that.

### Metrics

`/metrics` of `api` and `worker` needs `METRICS_TOKEN`, and Caddy does not pass it on. Names begin with `petakeu_`; they are defined in `utils/metrics.ts` (counted while working) and `utils/operational-metrics.ts` (read when asked). A test compares the rules and the dashboard with them.

To add one: define it there, use it, and put it on the dashboard or in a rule in `monitoring/`. Labels must have few values: never a user, a region or an address with an id in it.

### Traces

With `OTEL_EXPORTER_OTLP_ENDPOINT` set, requests, queries, jobs and calls to other servers are traced with OpenTelemetry. Any receiver of OTLP over HTTP will do. Queries are recorded without their values.
