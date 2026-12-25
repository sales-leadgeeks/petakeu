# Database Down

**Alert**: `PetakeuDependencyDown` for `database`. Nothing is lost, and work that was under way is done again afterwards. Meanwhile people who are signed in see the figures that their browser has kept, with a notice from when they are; everything else says that the service cannot be reached.

1. Look at the container and its last lines:

   ```bash
   docker compose ps --all postgres && docker compose logs --tail 50 postgres
   ```

2. Act on what they say:
   - `No space left on device`: [Disk full](storage-full.md).
   - `database system was interrupted` followed by `redo`: it repairs itself after a crash. Wait; this can take minutes.
   - The container has stopped: `docker compose up -d --wait postgres`.
   - `invalid page`, `could not read block`: the files are damaged. Stop everything (`docker compose stop`), copy the volume away, and [restore the last backup](restore.md).
   - `sorry, too many clients already`: see who holds connections, and restart what holds too many:

     ```bash
     docker compose exec postgres psql -U petakeu -c "SELECT client_addr, state, COUNT(*) FROM pg_stat_activity GROUP BY 1, 2 ORDER BY 3 DESC"
     ```

3. `api` and `worker` connect again by themselves. Check:

   ```bash
   docker compose exec api node -e "fetch('http://127.0.0.1:4000/healthz').then(async (r) => console.log(await r.text()))"
   ```

4. Look at `/admin/failed-work` for work that gave up meanwhile, and choose "Coba semua lagi".

---

Last followed on 25 December 2026 on the production stack, with the container killed in the middle of work: `/healthz` said 503, the web app showed kept figures, the database repaired itself with `redo`, and Petakeu was well again a second after it. Damaged files and `too many clients` were not staged.
