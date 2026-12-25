# Monitoring

Prometheus, Alertmanager, Grafana, Loki, Tempo and Alloy for the production stack. They start with the profile `monitoring` of `docker-compose.prod.yml`; see [the guide](../docs/error-handling-observability.md).

| File | For |
|---|---|
| `prometheus.yml`, `prometheus-rules.yml` | What is measured, and when somebody must look |
| `prometheus-rules.test.yml` | Tests of the rules: `promtool test rules` |
| `alertmanager.yml` | Who hears of it. `@…@` is filled in from the settings when it starts |
| `alloy.alloy`, `loki.yml` | Collects the logs of all containers and keeps them for 14 days |
| `tempo.yml` | Keeps traces for 7 days |
| `grafana/` | Data sources and the dashboard |

A test compares every metric that is named here with those that the server has.
