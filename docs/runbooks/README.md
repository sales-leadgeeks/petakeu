# Runbooks

What to do when something is wrong with a running Petakeu, step by step. All commands are for the directory of the clone on the server, such as `/opt/petakeu`. `.env` there has the line `COMPOSE_FILE=docker-compose.prod.yml`, so that `docker compose` knows which stack is meant.

| What you see | Runbook |
|---|---|
| The site does not open, or many requests fail | [Site down](site-down.md) |
| "The database does not answer" | [Database down](database-down.md) |
| "The redis does not answer", "The cache does not answer" | [Redis down](redis-down.md) |
| "The storage does not answer", downloads and uploads fail | [File storage down](storage-down.md) |
| The disk is almost full | [Disk full](storage-full.md) |
| Uploads stay on "Menunggu", reports never finish | [Stuck queue](stuck-queue.md) |
| An upload fails, or its figures are wrong | [Failed import](failed-import.md) |
| A new version does not work | [Going back](rollback.md) |
| Data is lost or spoiled, the server is gone | [Restoring a backup](restore.md) |
| A password or key must be replaced | [Replacing secrets](secret-rotation.md) |
| Somebody else used an account | [Compromised account](compromised-account.md) |

Installing and updating are in the [deployment guide](../deployment-guide.md).

## First look

```bash
docker compose ps --all
```

Every service should be `healthy`; `migrate` and `volumes` have ended with code 0. Then the log of whatever is not:

```bash
docker compose logs --tail 100 api
```

Each runbook ends with the day it was last followed on a running stack, and what came of it. Follow them again after larger changes, and write that down there.
