# Going Back to the Version Before

`scripts/deploy.sh` goes back by itself when a new version does not become healthy. Use this when it is healthy but wrong.

1. ```bash
   scripts/deploy.sh --rollback
   ```

   It makes a backup, starts the version before, and checks it. The database stays as it is: the version before can work with it, and data that was entered meanwhile is kept.

2. Check `/tentang` for the version, and what was wrong.

3. Keep the log of the version that did not work before it is gone:

   ```bash
   docker compose logs --no-color api worker > ../petakeu-problem.log
   ```

## When neither version becomes healthy

1. See why: [Site down](site-down.md).
2. When it is the data: [restore the backup](restore.md) that was made before the deployment. `docker compose run --rm backup list` shows it with its time.

## Further back

`scripts/deploy.sh v1.0.0` goes to any version. More than one step back is not tested. Restore a backup from the time of that version if it does not work with the present database.

---

Last followed on 25 December 2026 on the production stack, from one version to the next and back in 27 seconds, with data entered before kept. CI does the same with versions that do not start (`pnpm test:deploy`).
