# Failed Import

## An upload failed

1. As an administrator open `/admin/failed-work`. It lists what failed because of the system, with the technical cause. Remove the cause, for example with [File storage down](storage-down.md), and choose "Coba lagi".

2. Not on that list? Then the file itself is the problem, and the uploader sees why on "Unggah Data": a file with a password, no heading for region or amount, and so on. "Unduh templat" there gives a file that always works.

## Wrong figures were saved

Nothing has to be repaired in the database.

- **Not published yet**: upload the corrected file. The review shows old and new side by side. Visitors saw nothing.
- **Published**: upload the corrected file and publish it. Until then visitors keep seeing the figures published before.
- **The month is locked**: an administrator unlocks it under "Persetujuan", and locks it again afterwards.
- **A whole month must go back to an earlier state**: upload the earlier file again. "Riwayat" on "Unggah Data" has the original files, with "Unduh berkas asli".
- **Who saved what**: `/admin/audit`, and the history on each upload.

## Everything is wrong

[Restore a backup](restore.md). It replaces all data, not just one month.

---

Last followed on 25 December 2026 on the production stack, as part of the browser tests, which import, correct and publish against the real server (`pnpm test:fullstack`).
