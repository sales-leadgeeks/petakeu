# Redis Down

**Alert**: `PetakeuDependencyDown` for `redis` or `cache`. There are two: `cache` holds cached figures and the counters of request limits, `redis` holds the queues. The site works without either, and `/healthz` says `degraded`.

- Without `cache` the site is slower and still right.
- Without `redis` uploads and reports are accepted and wait. The database remembers them, so they are queued again within five minutes after it is back, also when Redis has lost everything.

1. See which one, and why:

   ```bash
   docker compose ps --all redis cache && docker compose logs --tail 30 redis cache
   ```

2. Start it:

   ```bash
   docker compose up -d --wait redis cache
   ```

3. `Bad file format reading the append only file`: the file was cut off, for example by a full disk. Repair it, or start with an empty one; nothing is lost with it:

   ```bash
   docker compose stop redis && docker compose run --rm --no-deps --entrypoint sh redis -c 'rm -rf /data/appendonlydir' && docker compose up -d --wait redis
   ```

4. `OOM command not allowed when used memory > 'maxmemory'` in the log of `api`: the queue is full. Nothing works on it: see [Stuck queue](stuck-queue.md).

---

Last followed on 25 December 2026 on the production stack, with each of the two stopped, with both, and with a damaged file: people could sign in, read and upload all the time, and an upload sent meanwhile was read afterwards. `OOM command not allowed` was not staged.
