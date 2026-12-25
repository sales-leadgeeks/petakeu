# Restoring a Backup

A restore replaces **all** figures, accounts and files. The database from before stays on the server under another name until somebody removes it.

## On the same server

1. See what there is. Times are WIB:

   ```bash
   pk run --rm backup list
   ```

2. ```bash
   scripts/restore.sh 1a2b3c4d
   ```

   Without an ID it takes the latest. It shows what is in the backup, asks you to type `restore`, backs up the present state, restores, compares rows and sums with the backup, and starts everything.

3. Sign in and look at the figures of the last month. Tell people that work since that backup must be done again.

4. A few days later, remove the former database: see [Disk full](storage-full.md).

## On a new server

You need the backups and `backup_password`. Nothing else.

1. Follow "First start" in the [deployment guide](../deployment-guide.md) up to `scripts/setup-production.sh`.

2. Put the password in place, and the backups where `BACKUP_DIR` points to, or set `BACKUP_REPOSITORY`:

   ```bash
   sudo install -m 444 /path/to/backup_password secrets/backup_password
   ```

3. Start the version that made the backup, or a later one: `scripts/deploy.sh v1.0.0`.

4. ```bash
   scripts/restore.sh --no-backup
   ```

   It also takes over the key with which stored secrets are encrypted, so authenticator apps keep working. Two days later empty `secrets/auth_secret_previous`.

5. Point the host name to the new server.

## When backups fail

**Alerts**: `PetakeuBackupTooOld`, `PetakeuNeverBackedUp`.

```bash
pk logs --tail 50 backup
```

- `wrong password or no key found`: `secrets/backup_password` is not the one the repository was made with.
- `repository is already locked`: a backup was cut off. `pk exec backup petakeu-backup unlock`
- `no space left`: [Disk full](storage-full.md).

Then make one now: `pk exec backup petakeu-backup run`. Once in a while read all of it back: `pk exec backup petakeu-backup check`.

---

Last followed on 25 December 2026 on the production stack, on the same server in 33 seconds: a month that was saved after the backup was gone, the others were back, and the former database was there to remove. CI restores on an empty server with other secrets (`pnpm test:production`). A second computer was not used.
