# Restoring a Backup

A restore replaces **all** figures, accounts and files. The database from before stays on the server under another name until somebody removes it.

## On the same server

1. See what there is. Times are WIB:

   ```bash
   docker compose run --rm backup list
   ```

2. ```bash
   scripts/restore.sh 1a2b3c4d
   ```

   Without an ID it takes the latest of this server. It shows what is in the backup, asks you to type `restore`, and reads and compares all of it while people go on working. Only then does it stop Petakeu, back up the present state, exchange the data and start again. That takes about half a minute.

   When a step fails before the exchange, nothing is replaced and Petakeu runs on with the data it had. The last lines say so, and the reason is above them.

3. Sign in and look at the figures of the last month. Tell people that work since that backup must be done again.

4. A few days later, remove the former database: see [Disk full](storage-full.md).

## On a new server

You need the backups and `backup_password`. Nothing else.

To try this without giving up the present server, give the new one a **copy** of the backups. Its own `SERVER_ID` keeps the two apart, but a trial has no business in the backups of the real one.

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

**Alerts**: `PetakeuBackupTooOld`, `PetakeuNeverBackedUp`. Administrators also get a message in Petakeu every morning while the last good backup is older than 26 hours.

```bash
docker compose logs --tail 50 backup
```

- `is empty, although there have been backups. Is the disk mounted?`: the directory in `BACKUP_DIR` has nothing in it. Mount the disk, then `docker compose up -d --force-recreate backup`. Only if the former backups are really gone, begin anew with `docker compose exec backup petakeu-backup init`.
- `wrong password or no key found`: `secrets/backup_password` is not the one the repository was made with.
- `repository is already locked`: another server that shares the repository was cut off. After half an hour this goes away by itself; `docker compose exec backup petakeu-backup unlock` does it now. Make sure that the other one is not backing up at this moment.
- `The dump of the database broke off`, `invalid page`: the database cannot be read completely. See [Database down](database-down.md), and keep the older backups: they may be the last good ones.
- `no space left`: [Disk full](storage-full.md).
- `does not answer`: the bucket in `BACKUP_REPOSITORY` cannot be reached.

A backup counts only when every step of it worked and the dump was read to its end. Make one now: `docker compose exec backup petakeu-backup run`. Once in a while read all of them back: `docker compose exec backup petakeu-backup check`.

---

Last followed on 25 December 2026 on the production stack, on the same server in 33 seconds: a month that was saved after the backup was gone, the others were back, and the former database was there to remove. CI restores on an empty server with other secrets (`pnpm test:production`). A second computer was not used.
