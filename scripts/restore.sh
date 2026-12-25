#!/bin/sh
# Replaces the data of the production stack with a backup:
#
#   scripts/restore.sh            the latest backup
#   scripts/restore.sh 1a2b3c4d   that one (docker compose -f docker-compose.prod.yml run --rm backup list)
#
# --yes          do not ask
# --no-backup    do not back up what is there now; for a new, empty server
set -eu
cd "$(dirname "$0")/.."

snapshot=latest
ask=1
save=1
for argument in "$@"; do
  case "$argument" in
    --yes) ask=0 ;;
    --no-backup) save=0 ;;
    -*) sed -n '2,8p' "$0" >&2; exit 2 ;;
    *) snapshot=$argument ;;
  esac
done
secrets=${SECRETS_DIR:-secrets}
compose() { docker compose --file docker-compose.prod.yml ${ENV_FILE:+--env-file "$ENV_FILE"} "$@"; }

compose up --detach --wait postgres
echo "This backup:"
# Without input of its own, or it takes the answer to the question below.
compose run --rm --no-deps -T restore show "$snapshot" < /dev/null
if [ $ask = 1 ]; then
  printf 'All figures, accounts and files are replaced with the backup "%s". Type the word "restore" to go on: ' "$snapshot"
  read -r answer
  [ "$answer" = restore ] || { echo "Nothing was changed."; exit 1; }
fi

compose stop web api worker backup
if [ $save = 1 ]; then
  echo "Backing up what is there now"
  compose run --rm --no-deps backup run
fi

# Codes of authenticator apps and secrets of webhooks are encrypted with it. The
# next start moves them to the present one.
former=$(mktemp)
trap 'rm -f "$former"' EXIT
compose run --rm --no-deps -T restore auth-secret "$snapshot" > "$former"
if ! cmp -s "$former" "$secrets/auth_secret"; then
  rm -f "$secrets/auth_secret_previous"
  install -m 444 "$former" "$secrets/auth_secret_previous"
  echo "Kept the AUTH_SECRET of the backup as $secrets/auth_secret_previous"
fi

compose stop storage
compose run --rm --no-deps restore restore "$snapshot"
compose up --detach --wait
echo "The stack runs with the data of the backup."
