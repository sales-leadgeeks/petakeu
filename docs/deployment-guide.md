# Deployment Guide

Petakeu runs on one Linux server with Docker. `docker-compose.prod.yml` has everything it needs: HTTPS, database, queues, file storage, PDF browser and backups.

CI does everything on this page with every commit: it starts the stack from nothing, lets every role do its work, backs up, restores on an empty server, deploys a version and rolls it back.

## What you need

- A server with 2 processors, 8 GB of memory and 50 GB of disk. The containers may use up to 7.5 GB together.
- Docker 27 or newer with the Compose plugin, `git`, `curl` and `openssl`.
- A host name that points to the server, and ports 80 and 443 open to visitors. Nothing else needs to be open.
- For invitations and notifications: an account at a mail server.

## First start

```bash
git clone https://github.com/sales-leadgeeks/petakeu.git /opt/petakeu
```

```bash
cd /opt/petakeu && scripts/setup-production.sh petakeu.example.go.id
```

This writes `.env` with the address of the site and `secrets/` with random values. It changes nothing that is there and adds what is missing, so run it again when an update needs a new setting or secret. **Keep a copy of `secrets/backup_password` somewhere else.** Without it nobody can read the backups.

Add the mail server to `.env`, and its password to `secrets/smtp_password` (`sudo`, the files are read-only):

```bash
printf 'SMTP_HOST=smtp.example.go.id\nSMTP_USER=petakeu\nEMAIL_FROM="Petakeu <no-reply@example.go.id>"\n' >> .env
```

Then start a released version. The script pulls its images, starts them and waits until the site says that it is well. With `--build` it builds them on the server instead. Until `v1.0.0` is there, take the release candidate `v1.0.0-rc.2`.

```bash
scripts/deploy.sh v1.0.0
```

GitHub keeps new images to the owner of the repository. If pulling them is denied, an owner makes each of the five public once under "Packages", or the server signs in with a token that may read packages: `docker login ghcr.io`.

The first version is also accepted while the host name does not point to the server yet, and the script then says that visitors cannot get there. Later versions need a valid certificate. For a site with an authority of your own, tell the script where its certificate is: `CURL_CA_BUNDLE=/path/to/root.crt scripts/deploy.sh …`.

The first administrator comes from the command line. It prints a link, valid once, to choose a password:

```bash
docker compose exec api node dist/cli/create-admin.js --email nama@example.go.id --name "Nama Lengkap"
```

Sign in, switch on two-step sign-in under "Profil & keamanan", and follow the three steps on the first page.

## Settings

All are in [Environment variables](environment-variables.md). They belong in `.env`; passwords belong in `secrets/`, one file each. After a change:

```bash
docker compose up -d --wait
```

| File in `secrets/` | For |
|---|---|
| `postgres_password`, `storage_password` | Database and file storage. Used by the containers only |
| `auth_secret` | Signs sessions and encrypts stored secrets. To replace it, see [the runbook](runbooks/secret-rotation.md) |
| `auth_secret_previous` | The one before, while it is being replaced. Otherwise empty |
| `smtp_password`, `oidc_client_secret` | Mail server and [single sign-on](single-sign-on.md). Empty means not used |
| `metrics_token` | For Prometheus |
| `app_database_password` | With it the server connects to the database; `postgres_password` is for the owner |
| `backup_password` | Encrypts the backups |
| `backup_storage_key` | Secret key of the bucket in `BACKUP_REPOSITORY`. Empty means not used |
| `grafana_password` | User `admin` of the dashboard |

## Updating

From an installation before v1.0, follow [Upgrading](upgrading.md) once.

```bash
scripts/deploy.sh v1.1.0
```

It adds secrets and settings that the new version needs, backs up, starts the new version, and asks the site from outside whether it is well. If not, it starts the version before again and shows the log. The database is only ever changed in ways that the version before can live with, so going back needs no restore:

```bash
scripts/deploy.sh --rollback
```

The site is away for less than a minute while the containers change. People keep their sessions and their work.

The workflow "Deploy" on GitHub does the same over SSH, once its secrets exist. They are listed at the top of `.github/workflows/deploy.yml`.

## Backups

Every night at 02.30 WIB database and files are backed up, encrypted, to `backups/` in the clone. Seven daily, five weekly and twelve monthly backups are kept. **A backup on the same disk does not survive the disk.** Point `BACKUP_DIR` to another disk, or `BACKUP_REPOSITORY` to storage elsewhere:

```bash
printf 'BACKUP_REPOSITORY=s3:https://s3.example.com/petakeu\nBACKUP_ACCESS_KEY=…\n' >> .env
```

The secret key of that bucket belongs in `secrets/backup_storage_key`.

See [Restoring a backup](runbooks/restore.md). Try it once before you need it.

## What runs

| Service | Does | Reaches |
|---|---|---|
| `web` | HTTPS, the web app, passes `/api` on. The only one that is published | `api` |
| `api` | Answers requests | database, cache, queues, storage, mail server, identity provider |
| `worker` | Reads uploads, makes reports, sends mail and webhooks, does what runs by the clock | the same, and the browser |
| `migrate` | Prepares database and storage, then ends. The others wait for it | database, storage |
| `browser` | Turns the print page into a PDF | `web` only |
| `backup` | Backs up every night | database, storage |
| `postgres`, `storage` | Data | nothing |
| `redis`, `cache` | Queues, which are never thrown away; cached figures, which may be | nothing |
| `volumes`, `backup-volumes` | Give new volumes to the right users, then end | nothing |

All of them run without root and without capabilities on a read-only disk, with limits for memory and rotated logs.

## More of it

- **More visitors, more reports**: `API_REPLICAS=2` and `WORKER_REPLICAS=2` in `.env`. They share the work; what runs by the clock runs once.
- **Behind a load balancer**: set `SITE_ADDRESS=:80` when it ends HTTPS itself, and name its address in `TRUSTED_PROXIES`. Otherwise everyone seems to come from one address and shares one request limit.
- **Visitors over IPv6**: `IPV6=true` in `.env`, which `setup-production.sh` sets by itself on a server that has such an address. Without it all of them seem to come from one address and share one request limit. Then do not give the host name an AAAA record. (Read from the documentation of Docker; there was no IPv6 to try it on.)
- **Without the PDF browser**: `PDF_BROWSER_URL=` in `.env` gives PDFs with tables only and frees 1.5 GB.

- **Not supported: a database or storage of a cloud provider.** The stack brings its own, and backup, restore and updates work with those only.

## Changes of your own

Files of this clone must stay as they are, or `deploy.sh` refuses to touch them. Put what you want different, such as more memory, into a file next to them:

```yaml
# docker-compose.own.yml
services:
  worker: { deploy: { resources: { limits: { memory: 2G } } } }
```

and name both files in `.env`. `docker compose`, `deploy.sh` and `restore.sh` then use them together:

```bash
sed -i 's/^COMPOSE_FILE=.*/COMPOSE_FILE=docker-compose.prod.yml:docker-compose.own.yml/' .env
```

## Watching it

`docker compose ps` shows every service as `healthy`, or as `Up` where there is nothing to ask. `https://<site>/healthz` answers `{"status":"healthy"}` for an uptime check from outside. When something is wrong, start with the [runbooks](runbooks/README.md).

A dashboard, searchable logs and alerts by e-mail are part of the stack: see [Monitoring](error-handling-observability.md#monitoring).
