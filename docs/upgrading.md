# Upgrading an Installation From Before v1.0

For servers that already run this stack, `scripts/deploy.sh` is all there is to it: see [Updating](deployment-guide.md#updating). The one exception is [a database of PostgreSQL 16](#a-stack-with-postgresql-16). The rest of this page is for an installation of the earlier `docker-compose.prod.yml`, with the services `postgres`, `redis`, `minio`, `api` and `web`.

Figures, uploads with their files, targets, notes, approvals, locked months and reports stay. **Accounts do not**: Petakeu used to trust tokens from elsewhere, and now has accounts of its own. Views that people saved belong to the former accounts and do not show up again. Allow half an hour, during which nobody can use Petakeu.

Until `v1.0.0` is there, take `v1.0.0-rc.2` instead of it in all commands on this page.

An installation whose server never started, with `Migration failed for 007_staged_ingestion.sql` in its log, holds nothing. Remove its volumes and follow [First start](deployment-guide.md#first-start) instead.

1. In the directory of the present installation, make a dump and keep it somewhere else:

   ```bash
   docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U petakeu -Fc petakeu > petakeu-before.dump
   ```

   The new stack knows only the database `petakeu` of the user `petakeu`. If `POSTGRES_USER` or `POSTGRES_DB` in your `.env` say something else, give them these names first.

2. Stop it. The volumes stay:

   ```bash
   docker compose -f docker-compose.prod.yml down
   ```

3. Get the new version, in the same directory, so that the volumes are found again:

   ```bash
   git fetch --tags && git checkout v1.0.0
   ```

   ```bash
   scripts/setup-production.sh petakeu.example.go.id
   ```

   This takes the passwords of database and storage over from `.env` and adds the lines that are missing there. Go through [Settings](deployment-guide.md#settings) for mail and the like; most earlier variables do nothing any more. Keep a copy of `.env`, then remove `POSTGRES_PASSWORD`, `MINIO_ROOT_PASSWORD` and `AUTH_SECRET` from it.

4. Copy the stored files into the volume with the new name. `petakeu_` is the name of the directory; `docker volume ls` shows yours:

   ```bash
   PETAKEU_VERSION=v1.0.0 docker compose run --rm --no-deps --volume petakeu_minio-data:/from:ro --entrypoint cp volumes -a /from/. /storage/
   ```

5. Set the former database aside. It belongs to PostgreSQL 16 and cannot be opened by the present version, 18:

   ```bash
   docker run --rm --volume petakeu_postgres-data:/from:ro --volume petakeu_postgres-16:/to ubuntu:26.04 cp -a /from/. /to/
   ```

   ```bash
   docker volume rm petakeu_postgres-data
   ```

   Then start the new one alone, and load the dump. No output means that all of it arrived:

   ```bash
   PETAKEU_VERSION=v1.0.0 docker compose up --detach --wait postgres
   ```

   ```bash
   docker compose exec -T postgres pg_restore -U petakeu --dbname petakeu --exit-on-error --no-owner --no-privileges < petakeu-before.dump
   ```

   Start the rest. This brings the tables up to date:

   ```bash
   scripts/deploy.sh v1.0.0
   ```

6. Make the first administrator, sign in, and compare the figures of the last months with the former ones:

   ```bash
   docker compose exec api node dist/cli/create-admin.js --email nama@example.go.id --name "Nama Lengkap"
   ```

   Some kabupaten/kota had wrong codes, such as 3271 for Kota Bandung. Their figures stay with the region of that name, now under its right code.

7. Invite people under "Pengguna", and make a backup: `docker compose exec backup petakeu-backup run`. After some weeks remove the former volumes: `docker volume rm petakeu_minio-data petakeu_postgres-16`.

**Going back**: `docker compose down`, then check out the former commit and put the former `.env` lines back. Give the former database its name again, and start:

```bash
docker volume rm petakeu_postgres-data
```

```bash
docker run --rm --volume petakeu_postgres-16:/from:ro --volume petakeu_postgres-data:/to ubuntu:26.04 cp -a /from/. /to/
```

```bash
docker compose -f docker-compose.prod.yml up -d
```

## A Stack With PostgreSQL 16

For a server that was built from `main` before 26 December 2026, and so has PostgreSQL 16. PostgreSQL cannot open files of another major version, so `scripts/deploy.sh` finds the new version not well and goes back to the one before. Nothing is lost by trying. To bring the data over, with Petakeu away for some minutes:

1. Make a backup, and note the ID at the end of its last line:

   ```bash
   docker compose exec backup petakeu-backup run
   ```

2. Stop Petakeu and set the former database aside:

   ```bash
   docker compose down
   ```

   ```bash
   docker run --rm --volume petakeu_postgres-data:/from:ro --volume petakeu_postgres-16:/to ubuntu:26.04 cp -a /from/. /to/
   ```

   ```bash
   docker volume rm petakeu_postgres-data
   ```

3. Start the new version. Its database is empty at first, so nobody can sign in yet:

   ```bash
   scripts/deploy.sh --no-backup v1.0.0
   ```

4. Bring the backup back, with its ID instead of `1a2b3c4d`. This compares all rows and sums:

   ```bash
   scripts/restore.sh --no-backup 1a2b3c4d
   ```

5. After some weeks remove the former database: `docker volume rm petakeu_postgres-16`.

**Going back**: `docker compose down`, `docker volume rm petakeu_postgres-data`, copy as in step 2 with `petakeu_postgres-16` and `petakeu_postgres-data` exchanged, and `scripts/deploy.sh --no-backup` with the former version. What was entered since is not in it.

---

Last followed on 25 December 2026, and for the database again on 26 December with PostgreSQL 18: an installation at migration 019 with 78 figures, a stored file, a target, a published workflow, a locked month and a report. All of them were there afterwards, and a backup and a restore worked. Going back was tried as well, up to the database. [A stack with PostgreSQL 16](#a-stack-with-postgresql-16) was moved and taken back on 26 December 2026, with 514 figures and a stored file.
