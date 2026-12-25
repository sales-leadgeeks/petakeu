# File Storage Down

**Alert**: `PetakeuDependencyDown` for `storage`. Figures, map and accounts work. Uploading files, and downloading or making reports, do not. An upload is refused with "Penyimpanan berkas sedang tidak dapat dihubungi", so whoever sent it has to do so again.

1. ```bash
   docker compose ps --all storage && docker compose logs --tail 50 storage
   ```

2. - The container has stopped: `docker compose up -d --wait storage`.
   - `drive is full`, `Storage reached its minimum free drive threshold`: [Disk full](storage-full.md).
   - `file access denied`: the volume belongs to somebody else. `docker compose up -d --wait` sets that right; the service `volumes` does it.

3. Check that a file can be read: open "Laporan" and download an old report.

4. Reports, and uploads that were sent just before, may have failed meanwhile. They are on `/admin/failed-work`. Choose "Coba semua lagi".

---

Last followed on 25 December 2026 on the production stack, with the container stopped: the alert was raised within five minutes, an upload was refused with the message above, and everything worked again after step 2. A full disk and wrong owners were not staged.
