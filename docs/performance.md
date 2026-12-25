# Performance

What Petakeu must reach, and what it reached on 25 December 2026. Measure it yourself with:

```bash
pnpm test:performance
```

This needs Docker and about ten minutes on a computer that does nothing else. It makes five years of invented figures for all 514 kabupaten/kota (`--months`), then lets 50 people (`--users`) use the built server at once. Database, cache, server, worker and web server share two processors, as on a small server.

Two processors (Intel(R) Xeon(R) Processor @ 2.80GHz), 116,565 payments of 514 regions in 60 months.

| What | Budget | Measured | |
|---|---|---|---|
| Ranking, p95 | 200 ms | **143 ms** | median 37, slowest 347, 1413 requests of 50 people |
| Matrix, p95 | 200 ms | **86 ms** | median 17, slowest 349, 1480 requests of 50 people |
| Overview, p95 | 1000 ms | **578 ms** | median 33, slowest 1452, 1327 requests of 50 people |
| Map of the country, cached, p95 | 300 ms | **11 ms** | median 6, slowest 83, 1493 requests of 50 people |
| Map of the country, not cached, p95 | 1000 ms | **69 ms** | median 61 |
| Ranking, not cached, p95 | 1000 ms | **43 ms** | median 32 |
| Matrix of a year, not cached, p95 | 1000 ms | **87 ms** | median 52 |
| Overview of a year, not cached, p95 | 1000 ms | **81 ms** | median 72 |
| Forecast, not cached, p95 | 1000 ms | **216 ms** | median 167 |
| Import of 500 rows until they are on screen | 3000 ms | **440 ms** | median 291 |
| First load of /map, largest paint | 2500 ms | **1752 ms** | median of 5; slowest 1800 |
| Scripts of /map, compressed | 250 kB | **203 kB** |  |

Each of the 50 asks again a second after an answer, mostly for the last month and the whole country, otherwise for one of 24 months, a province, a type of revenue or another basis. The first visit is that of a phone on a slow 4G connection (1.6 Mbit/s, 150 ms) with a processor four times slower than the one above. The banner of demo data is left out there: it would be the largest text on the page, and no real server has it.

CI does not run this, because its computers are too different from one day to the next. It does check the size of the app after each build: `node scripts/check-bundle-size.mjs`.

## What makes it fast

- **Sums are made when figures change, not when somebody asks.** `mv_monthly_figures` has one row per region and month, `mv_payments_with_cut` one per type as well. See [Database schema](database-schema.md#9-payment_facts-mv_payments_with_cut-and-mv_monthly_figures). Refreshing both takes 2.4 seconds with five years of figures; confirming and publishing wait for it.
- **Answers are cached** until figures change. When many ask the same before it is there, one request works it out and the others wait.
- **The cost of a query is in its plan.** The indexes were used well from the start. What was slow was found with `auto_explain`: JIT compilation of queries that ran for milliseconds, sorting thousands of rows by the name of their region, and a subquery that ran once for each of 17,000 rows.
- **The map comes after the page.** Leaflet is loaded beside the data, and all files are compressed when the app is built.

## Large files

A workbook may hold 35,000 figures. One year of all kabupaten/kota with five types is 30,840. Two files of nearly that size, read and then saved at the same moment, needed at most 1 GB in the worker, 480 MB in the API and 440 MB in the database, of 1.5, 1 and 1 GB that they may use. One takes 6 seconds to read and 6 to save.

## Looking for the reason when something is slow

The dashboard shows how long requests and queries take: see [Monitoring](error-handling-observability.md#monitoring). To see the plans of slow queries on a test database:

```sql
ALTER ROLE petakeu SET session_preload_libraries = 'auto_explain';
ALTER ROLE petakeu SET auto_explain.log_min_duration = '100ms';
ALTER ROLE petakeu SET auto_explain.log_analyze = on;
```

They appear in the log of PostgreSQL after the server has connected again. `ALTER ROLE petakeu RESET ALL` ends it.
