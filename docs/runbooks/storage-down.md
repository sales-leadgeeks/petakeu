# File Storage Down

**Alert**: `PetakeuDependencyDown` for `storage`. Figures, map and accounts work. Uploading files, and downloading or making reports, do not.

1. ```bash
   pk ps --all storage && pk logs --tail 50 storage
   ```

2. - The container has stopped: `pk up -d --wait storage`.
   - `drive is full`, `Storage reached its minimum free drive threshold`: [Disk full](storage-full.md).
   - `file access denied`: the volume belongs to somebody else. `pk up -d --wait` sets that right; the service `volumes` does it.

3. Check that a file can be read: open "Laporan" and download an old report.

4. Uploads and reports that failed meanwhile are on `/admin/failed-work`. Choose "Coba semua lagi".
