# Replacing Secrets

Files in `secrets/` are read-only on purpose. `random` makes a new value:

```bash
random() { openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_'; }
```

## `auth_secret`

It signs access tokens and encrypts authenticator secrets and webhook secrets. Nobody has to sign in again: the web app renews its token by itself.

1. ```bash
   sudo cp secrets/auth_secret secrets/auth_secret_previous && random | sudo tee secrets/auth_secret > /dev/null
   ```

2. ```bash
   docker compose up -d --force-recreate --wait migrate api worker backup
   ```

   The log of `migrate` (`docker compose logs migrate`) says `Stored secrets moved to the new AUTH_SECRET`, and how many there were.

3. A day later, or at once when the old one has leaked:

   ```bash
   sudo truncate -s 0 secrets/auth_secret_previous && docker compose up -d --force-recreate --wait migrate api worker backup
   ```

## `postgres_password`

1. ```bash
   random | sudo tee secrets/postgres_password > /dev/null
   ```

2. ```bash
   docker compose exec postgres psql -U petakeu -c "ALTER ROLE petakeu PASSWORD '$(sudo cat secrets/postgres_password)'"
   ```

3. ```bash
   docker compose up -d --force-recreate --wait
   ```

## `app_database_password`

With it `api` and `worker` connect. `migrate` gives it to their role:

```bash
random | sudo tee secrets/app_database_password > /dev/null && docker compose up -d --force-recreate --wait migrate api worker
```

## `storage_password`

```bash
random | sudo tee secrets/storage_password > /dev/null && docker compose up -d --force-recreate --wait
```

## `backup_password`

restic keeps the data and changes only the key. Add the new one, then remove the old one:

1. ```bash
   random | sudo tee secrets/backup_password.new > /dev/null && sudo chmod 444 secrets/backup_password.new
   ```

2. ```bash
   docker compose run --rm --no-deps -v "$PWD/secrets/backup_password.new:/run/secrets/backup_password_new:ro" backup new-password
   ```

   Go on **only** when it says `The backups open with the new password`. Otherwise the present password is still the right one, and replacing the file would lock you out of every backup.

3. ```bash
   sudo mv secrets/backup_password.new secrets/backup_password && docker compose up -d --force-recreate --wait backup && docker compose exec backup petakeu-backup run
   ```

   The last line must be `Backup finished:` with an ID.

4. Replace the copy in your password manager. Backups that were copied elsewhere before still have the old password, so keep that one as long as those copies.

## Others

- `smtp_password`, `oidc_client_secret`, `metrics_token`: change the file, then `docker compose up -d --force-recreate --wait api worker` (and `prometheus alertmanager` with monitoring).
- API keys and webhooks: on `/admin/integrations`. Make the new one first.

---

Last followed on 25 December 2026 on the production stack, for `auth_secret`, `postgres_password`, `storage_password` and `backup_password`: sessions went on, and backups made before the change could still be read. The secrets under "Others" were not replaced.
