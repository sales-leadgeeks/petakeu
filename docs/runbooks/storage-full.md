# Disk Full

**Alert**: `ServerDiskAlmostFull`, below 15% free. When nothing is left the database stops first.

1. See what takes the space:

   ```bash
   df -h && docker system df && sudo sh -c 'du -xsh /var/lib/docker/volumes/* backups | sort -h | tail'
   ```

2. Remove what is safe to remove, in this order, until there is room:

   ```bash
   docker image prune --all --filter "until=168h"
   ```

   Images of versions that do not run. Afterwards `scripts/deploy.sh --rollback` has to pull the version before again.

   ```bash
   docker builder prune --all
   ```

   What building images left behind.

   Former databases, kept by a restore:

   ```bash
   docker compose exec postgres psql -U petakeu -d postgres -c "SELECT datname, pg_size_pretty(pg_database_size(datname)) FROM pg_database WHERE datname LIKE 'petakeu_before_%'"
   ```

   ```bash
   docker compose exec postgres dropdb -U petakeu petakeu_before_20270105093000
   ```

3. Keep fewer backups (`BACKUP_KEEP_DAILY` and the others in `.env`), or move them elsewhere with `BACKUP_REPOSITORY`. The next backup removes what is too many.

4. Do **not** delete anything in `/var/lib/docker/volumes` by hand, and never `docker volume prune` or `docker system prune --volumes` while the stack is stopped: volumes without a running container count as unused, the database among them.

5. If the database has stopped: once there is room, `docker compose up -d --wait`.

---

Last followed on 25 December 2026 on the production stack, on a server with room left: the commands of step 1, and removing a former database. The two `prune` commands and a disk that is really full were not tried.
