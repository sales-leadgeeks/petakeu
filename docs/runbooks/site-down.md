# Site Down

**Alerts**: `PetakeuDown`, `PetakeuManyErrors`

1. See what is not `healthy`:

   ```bash
   docker compose ps --all
   ```

2. Ask from the server itself. This tells a broken Petakeu from a broken way to it:

   ```bash
   docker compose exec api node -e "fetch('http://127.0.0.1:4000/healthz').then(async (r) => console.log(r.status, await r.text()))"
   ```

   - `200 {"status":"healthy"}`: Petakeu is well. Look at the host name (`dig`), the firewall, the certificate and the log of `web` (`docker compose logs --tail 50 web`).
   - `503 {"status":"unhealthy"}`: the database is away. Continue with [Database](database-down.md).
   - `200 {"status":"degraded"}`: the site works, but something behind it is away. The status in the sidebar of the app names it, and step 1 shows its container. Continue with [Redis](redis-down.md), [File storage](storage-down.md) or [Stuck queue](stuck-queue.md).
   - No answer: continue here.

3. Read why the server does not start or stops:

   ```bash
   docker compose logs --tail 60 migrate api
   ```

   - `The database misses … migration(s)`: `migrate` has not run or failed. Its own log says why. Start it again with `docker compose up -d --wait`.
   - `Set either … or …_FILE`, `must be set`: a setting is wrong. Correct `.env` or `secrets/`.
   - Killed without a message: out of memory. `docker inspect --format '{{.State.OOMKilled}}' $(docker compose ps --all --quiet api)` answers `true`. Raise its limit in [a file of your own](../deployment-guide.md#changes-of-your-own), or find what grew on the dashboard.

4. Start everything that is not running:

   ```bash
   docker compose up -d --wait
   ```

5. When this began with a new version, [go back](rollback.md).

---

Last followed on 25 December 2026 on the production stack, with the container of `api` killed: step 4 had the site back in 10 seconds.
