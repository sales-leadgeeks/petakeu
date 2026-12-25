# Upgrading an Installation From Before v1.0

For servers that already run this stack, `scripts/deploy.sh` is all there is to it: see [Updating](deployment-guide.md#updating). This page is for an installation of the earlier `docker-compose.prod.yml`, with the services `postgres`, `redis`, `minio`, `api` and `web`.

Figures, uploads with their files, targets, notes, approvals, locked months and reports stay. **Accounts do not**: Petakeu used to trust tokens from elsewhere, and now has accounts of its own. Views that people saved belong to the former accounts and do not show up again. Allow half an hour, during which nobody can use Petakeu.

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

5. Start it. The first start changes the database, and rebuilds its indexes, because the new image sorts text in another way:

   ```bash
   scripts/deploy.sh v1.0.0
   ```

6. Make the first administrator, sign in, and compare the figures of the last months with the former ones:

   ```bash
   docker compose exec api node dist/cli/create-admin.js --email nama@example.go.id --name "Nama Lengkap"
   ```

   Some kabupaten/kota had wrong codes, such as 3271 for Kota Bandung. Their figures stay with the region of that name, now under its right code.

7. Invite people under "Pengguna", and make a backup: `docker compose exec backup petakeu-backup run`. After some weeks remove the former volume: `docker volume rm petakeu_minio-data`.

**Going back**: `docker compose down`, then check out the former commit and put the former `.env` lines back. `docker volume rm petakeu_postgres-data`, start the former database alone, and load the dump before anything else starts:

```bash
docker compose -f docker-compose.prod.yml up -d --wait postgres
```

```bash
docker compose -f docker-compose.prod.yml exec -T postgres pg_restore -U petakeu --dbname petakeu --clean --if-exists < petakeu-before.dump
```

---

Last followed on 25 December 2026: an installation at migration 019 with 78 figures, a stored file, a target, a published workflow, a locked month and a report. All of them were there afterwards, and a backup and a restore worked. Going back was tried as well, up to the database.
