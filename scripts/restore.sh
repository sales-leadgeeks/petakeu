#!/bin/sh
# Replaces all figures, accounts and files of the production stack with those of
# a backup:
#
#   scripts/restore.sh [--yes] [--no-backup] [ID]
#
# The IDs are in `docker compose run --rm backup list`; without one it takes the
# latest of this server. Petakeu goes on until everything of the backup is read
# and compared, and starts again as it was when a step fails before the exchange.
#
# --yes          do not ask
# --no-backup    do not back up what is there now; for a new, empty server
set -eu
cd "$(dirname "$0")/.."
. scripts/lib/production.sh

wanted=latest
ask=1
save=1
for argument in "$@"; do
  case "$argument" in
    --yes) ask=0 ;;
    --no-backup) save=0 ;;
    -*) sed -n '2,13p' "$0" >&2; exit 2 ;;
    *) wanted=$argument ;;
  esac
done
secrets=$(setting SECRETS_DIR)
secrets=${secrets:-secrets}

say() { echo "[restore] $*"; }
# Without input of its own, or it takes the answer to the question below.
tool() { compose run --rm --no-deps -T restore "$@" < /dev/null; }

former=$(mktemp)
phase=reading
finish() {
  code=$?
  trap - EXIT
  rm -f "$former"
  [ $code != 0 ] || exit 0
  case $phase in
    asking) ;;
    reading)
      tool discard > /dev/null 2>&1 || true
      say "Nothing was replaced, and Petakeu was not stopped. The reason is above" >&2
      ;;
    stopped)
      say "Nothing was replaced. Starting Petakeu again with the data that it had" >&2
      tool discard > /dev/null 2>&1 || true
      start > /dev/null 2>&1 || say "It does not start. See docs/runbooks/site-down.md" >&2
      say "The reason is above" >&2
      ;;
    exchanged) say "The data of the backup is in place, but a step after it failed; the reason is above. Go on with docs/runbooks/site-down.md" >&2 ;;
  esac
  exit $code
}
trap finish EXIT
trap 'exit 130' INT TERM

compose up --detach --no-build --wait postgres
# Its ID, once: "latest" would be another one after the backup below.
backup=$(tool find "$wanted")
echo "This backup:"
tool show "$backup"
if [ $ask = 1 ]; then
  phase=asking
  printf 'All figures, accounts and files are replaced with the backup "%s". Type the word "restore" to go on: ' "$backup"
  read -r answer || answer=
  [ "$answer" = restore ] || { echo "Nothing was changed."; exit 1; }
  phase=reading
fi

say "Reading the backup. Petakeu goes on meanwhile"
tool prepare "$backup"

phase=stopped
say "Stopping Petakeu"
compose stop web api worker backup
if [ $save = 1 ]; then
  say "Backing up what is there now"
  # Older ones stay: the one that is wanted could be among those that are due to go.
  compose run --rm --no-deps -T backup run --keep-all < /dev/null || { say "That failed. --no-backup goes on without it" >&2; exit 1; }
fi
compose stop storage
tool files "$backup"

# Codes of authenticator apps and secrets of webhooks are encrypted with it. The
# next start moves them to the present one.
tool auth-secret "$backup" > "$former"
if ! cmp -s "$former" "$secrets/auth_secret"; then
  rm -f "$secrets/auth_secret_previous"
  install -m 444 "$former" "$secrets/auth_secret_previous"
  say "Kept the AUTH_SECRET of the backup as $secrets/auth_secret_previous"
fi

tool swap
phase=exchanged
tool tidy "$backup"
say "Starting Petakeu"
start
say "Petakeu runs with the data of the backup $backup"
