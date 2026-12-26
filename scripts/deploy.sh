#!/bin/sh
# Brings the production stack in this directory, a clone of the repository, to
# another version:
#
#   scripts/deploy.sh v1.3.0           pulls the images of that version
#   scripts/deploy.sh --build v1.3.0   builds them here instead
#   scripts/deploy.sh --rollback       back to the version before
#
# It backs up first. When the new version does not become healthy, the version
# before is started again by itself. --no-backup and --no-pull skip these steps.
set -eu

# Read as a whole before anything runs: the checkout below replaces this file.
main() {
  cd "$(dirname "$0")/.."
  . scripts/lib/production.sh
  state=${DEPLOY_STATE_DIR:-.deploy}
  target=
  images=pull
  save=1
  back=0
  for argument in "$@"; do
    case "$argument" in
      --build) images=build ;;
      --no-pull) images=none ;;
      --no-backup) save=0 ;;
      --rollback) back=1; target=$(cat "$state/previous" 2> /dev/null) || fail "There is no version before this one" ;;
      -*) usage ;;
      *) target=$argument ;;
    esac
  done
  [ -n "$target" ] || usage
  [ -e "$settings" ] || fail "$settings is missing. Run scripts/setup-production.sh first"
  git diff --quiet HEAD || fail "Files of this clone were changed. Settings belong in $settings"

  mkdir -p "$state"
  exec 9> "$state/lock"
  flock -n 9 || fail "Another deployment is running"

  current=$(cat "$state/current" 2> /dev/null || true)
  if ! git rev-parse --quiet --verify "$target^{commit}" > /dev/null; then git fetch --quiet --tags origin; fi
  git rev-parse --quiet --verify "$target^{commit}" > /dev/null || fail "There is no version $target"
  # The files of the version that runs, not those that happen to be here: after an interrupted deployment
  # or a "git pull" they are others. Written down when it was deployed, because a branch moves.
  current_commit=$(cat "$state/current-commit" 2> /dev/null || git rev-parse "${current:-HEAD}^{commit}")

  say "From ${current:-nothing} to $target"
  use "$target" "$target"
  # A new version may need a new secret or setting. What is there stays as it is, and the version before has its own.
  added=
  if [ $back = 0 ] && ! added=$(scripts/setup-production.sh 2>&1); then
    echo "$added" >&2
    use "$current_commit" "$current"
    fail "The secrets and settings that $target needs could not be made. Nothing was changed"
  fi
  echo "$added" | sed -n 's/^\(made\|added\) /[deploy] &/p'
  # Nothing that runs has changed yet.
  if ! prepare_images; then
    use "$current_commit" "$current"
    fail "The images of $target are not available. Nothing was changed"
  fi
  if [ $save = 1 ] && [ -n "$current" ]; then
    say "Backing up"
    if ! back_up; then
      use "$current_commit" "$current"
      fail "The backup failed. Nothing was changed. --no-backup goes on without one"
    fi
  fi

  if start_and_check; then
    if [ -n "$current" ] && [ "$current" != "$target" ]; then echo "$current" > "$state/previous"; fi
    echo "$target" > "$state/current"
    git rev-parse HEAD > "$state/current-commit"
    echo "$target" >> "$state/history"
    remove_old_images
    say "$target runs"
    return 0
  fi

  compose logs --no-color --tail 40 postgres migrate api worker web >&2 || true
  if [ -z "$current" ]; then fail "$target did not become healthy, and there is no version before it"; fi
  say "$target did not become healthy. Going back to $current"
  use "$current_commit" "$current"
  if start_and_check; then fail "Went back to $current. The log above shows what was wrong with $target"; fi
  fail "$current does not become healthy either. See docs/runbooks/rollback.md"
}

say() { echo "[deploy] $*"; }
fail() { echo "[deploy] $*" >&2; exit 1; }
usage() { sed -n '2,11p' "$0" >&2; exit 2; }

# shellcheck disable=SC2016
ASK_INSIDE='fetch("http://127.0.0.1:4000/healthz").then((r) => r.json()).then((b) => process.exit(b.status === "healthy" ? 0 : 1), () => process.exit(1))'

# use COMMIT VERSION: files of that commit, images of that version.
use() {
  git checkout --quiet --detach "$1"
  others=$(grep -v '^PETAKEU_VERSION=' "$settings" || true)
  printf '%s\nPETAKEU_VERSION=%s\n' "$others" "$2" > "$settings"
}

prepare_images() {
  case "$images" in
    pull) say "Pulling the images"; compose pull --quiet ;;
    build) say "Building the images"; compose build --quiet && compose pull --quiet --ignore-buildable ;;
    none) compose config --images | while read -r image; do docker image inspect "$image" > /dev/null 2>&1 || { say "$image is not here"; return 1; }; done ;;
  esac
}

# In the container that is there, which has the version that runs. One of its own when it is not running.
back_up() {
  running=$(compose ps --quiet backup 2> /dev/null || true)
  if [ -n "$running" ]; then docker exec "$running" petakeu-backup run; return; fi
  compose up --detach --no-build --no-recreate --wait postgres && compose run --rm --no-deps -T backup run < /dev/null
}

start_and_check() {
  say "Starting"
  # Before the database that they use, so that they can finish what they are doing.
  if [ -n "$current" ]; then compose stop web api worker || true; fi
  start || return 1
  # Through the front door, with the certificate that visitors get.
  site=$(setting SITE_ADDRESS)
  http_port=$(setting HTTP_PORT); https_port=$(setting HTTPS_PORT)
  case "$site" in
    "" | :*) address="http://127.0.0.1:${http_port:-80}/healthz"; route= ;;
    *) address="https://$site:${https_port:-443}/healthz"; route="--connect-to $site:${https_port:-443}:127.0.0.1:${https_port:-443}" ;;
  esac
  tries=30
  while [ $tries -gt 0 ]; do
    # shellcheck disable=SC2086
    answer=$(curl --silent --show-error --max-time 10 $route "$address" 2>&1 | head -n 1)
    case "$answer" in *'"healthy"'*) return 0 ;; esac
    tries=$((tries - 1))
    sleep 2
  done
  say "$address answers: ${answer:-nothing}"
  # Before the host name points here nobody issues a certificate. There is no version to go back to, and a
  # new server has to be filled before visitors are sent to it.
  if [ -z "$current" ] && compose exec -T api node -e "$ASK_INSIDE"; then
    say "Petakeu itself is well, but visitors do not get to it yet. Does ${site:-the host name} point to this server, are ports 80 and 443 open, and is its certificate valid?"
    return 0
  fi
  return 1
}

# Those of this version and the one before stay, for a way back without a
# network. Only images of versions that were deployed here are touched.
remove_old_images() {
  keep=" $(cat "$state/current") $(cat "$state/previous" 2> /dev/null || true) "
  docker image ls --format '{{.Repository}} {{.Tag}}' | while read -r repository tag; do
    case "$repository" in */petakeu-server | */petakeu-web | */petakeu-browser | */petakeu-backup | */petakeu-postgres) ;; *) continue ;; esac
    case "$keep" in *" $tag "*) continue ;; esac
    if grep -qxF "$tag" "$state/history"; then docker image rm "$repository:$tag" > /dev/null 2>&1 || true; fi
  done
}

main "$@"
