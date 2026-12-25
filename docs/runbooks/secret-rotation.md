# Replacing Secrets

Files in `secrets/` are read-only on purpose. `random` makes a new value:

```bash
random() { openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_'; }
```

## `auth_secret`

It signs access tokens and encrypts authenticator secrets and webhook secrets. Nobody has to sign in again.

1. ```bash
   sudo cp secrets/auth_secret secrets/auth_secret_previous && random | sudo tee secrets/auth_secret > /dev/null
   ```

2. ```bash
   pk up -d --force-recreate --wait migrate api worker backup
   ```

   The log of `migrate` says `Stored secrets moved to the new AUTH_SECRET`.

3. A day later, or at once when the old one has leaked:

   ```bash
   sudo truncate -s 0 secrets/auth_secret_previous && pk up -d --force-recreate --wait migrate api worker backup
   ```

## `postgres_password`

1. ```bash
   random | sudo tee secrets/postgres_password > /dev/null
   ```

2. ```bash
   pk exec postgres psql -U petakeu -c "ALTER ROLE petakeu PASSWORD '$(sudo cat secrets/postgres_password)'"
   ```

3. ```bash
   pk up -d --force-recreate --wait
   ```

## `storage_password`

```bash
random | sudo tee secrets/storage_password > /dev/null && pk up -d --force-recreate --wait
```

## `backup_password`

restic keeps the data and changes only the key. Add the new one, then remove the old one:

1. ```bash
   random | sudo tee secrets/backup_password.new > /dev/null && sudo chmod 444 secrets/backup_password.new
   ```

2. ```bash
   pk run --rm --no-deps --entrypoint restic -v "$PWD/secrets/backup_password.new:/new:ro" -e RESTIC_REPOSITORY=/backups -e RESTIC_PASSWORD_FILE=/run/secrets/backup_password backup key passwd --new-password-file /new
   ```

3. ```bash
   sudo mv secrets/backup_password.new secrets/backup_password && pk up -d --force-recreate --wait backup && pk exec backup petakeu-backup run
   ```

4. Replace the copy in your password manager.

## Others

- `smtp_password`, `oidc_client_secret`, `metrics_token`: change the file, then `pk up -d --force-recreate --wait api worker` (and `prometheus alertmanager` with monitoring).
- API keys and webhooks: on `/admin/integrations`. Make the new one first.
