#!/bin/sh
# Backs up the database and the stored files, encrypted, and brings them back.
#
#   petakeu-backup schedule          every day at BACKUP_TIME; the default
#   petakeu-backup run [--keep-all]  once, now; --keep-all leaves older backups alone, whatever their age
#   petakeu-backup init              begin an empty repository, although this server has had one
#   petakeu-backup list              what there is
#   petakeu-backup find [ID]         the ID of a backup; without one the latest of this server
#   petakeu-backup show [ID]         what is in it: rows and sums
#   petakeu-backup check             read the repository and look for damage
#   petakeu-backup new-password      take /run/secrets/backup_password_new instead of the present one
#   petakeu-backup unlock            after a backup on another server was cut off
#
# Steps of scripts/restore.sh: prepare ID, auth-secret ID, files ID, swap, tidy ID, discard.
set -eu

export RESTIC_REPOSITORY="${BACKUP_REPOSITORY:-/backups}"
export RESTIC_PASSWORD_FILE=/run/secrets/backup_password
export RESTIC_CACHE_DIR=/tmp/restic
export HOME=/tmp
export PGHOST=postgres PGUSER=petakeu PGDATABASE=petakeu
PGPASSWORD=$(cat /run/secrets/postgres_password)
export PGPASSWORD
if [ -s /run/secrets/backup_storage_key ]; then
  AWS_SECRET_ACCESS_KEY=$(cat /run/secrets/backup_storage_key)
  export AWS_SECRET_ACCESS_KEY
fi

WORK=/work
# Two servers may share a repository, for example while one takes over from the other. Each keeps its own backups.
SERVER=${SERVER_ID:-petakeu}
NOTHING_YET=77

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

# What must be the same after a restore. Lines may be added; a restore compares those that the backup has.
MANIFEST="SELECT 'payments ' || COUNT(*) || ' ' || COALESCE(SUM(gross_amount), 0) FROM payments
UNION ALL SELECT 'targets ' || COUNT(*) || ' ' || COALESCE(SUM(target), 0) FROM revenue_targets
UNION ALL SELECT 'users ' || COUNT(*) FROM users
UNION ALL SELECT 'uploads ' || COUNT(*) FROM uploads
UNION ALL SELECT 'reports ' || COUNT(*) FROM report_jobs
UNION ALL SELECT 'audit ' || COUNT(*) FROM audit_logs
UNION ALL SELECT 'migrations ' || COUNT(*) FROM _migrations
UNION ALL SELECT 'demo ' || COUNT(*) FROM uploads WHERE created_by = 'system:demo'"

record() {
  psql -q -v ok="$1" -v detail="$2" <<'SQL' || log "The result could not be written to the database"
INSERT INTO backup_runs(ok, detail) VALUES (:'ok', :'detail');
SQL
}

# One at a time: a backup, or a step of a restore, on this server.
only_one() {
  exec 9> "$WORK/lock"
  flock "$@" 9 || { log "Another backup is running"; exit 1; }
}

open_repository() {
  # 10: there is none. A wrong password must not look like that.
  opened=0
  timeout 180 restic cat config > /dev/null || opened=$?
  case $opened in
    0) ;;
    10)
      # Right for a new server. For one that has had backups, the disk is probably not mounted, and
      # beginning anew on what lies below it would look well and keep nothing.
      # The file as well as the database, which may be one that was restored from before its first backup.
      if [ -e "$WORK/last-success" ] || [ "$(psql -qAt -c 'SELECT EXISTS (SELECT 1 FROM backup_runs WHERE ok)')" != f ]; then
        log "$RESTIC_REPOSITORY is empty, although there have been backups. Is the disk mounted? To begin anew: petakeu-backup init"
        return 1
      fi
      restic init
      ;;
    124) log "$RESTIC_REPOSITORY does not answer"; return 1 ;;
    *) return $opened ;;
  esac
  # Of a backup that was cut off here. Those of other servers stay for half an hour.
  restic unlock --quiet
}

dump() {
  rm -rf "$WORK/data"
  mkdir -p "$WORK/data"
  # Dump and manifest look at the same moment, whatever people do meanwhile. psql goes on after a command
  # that failed, so the command leaves a mark when it did not.
  psql -v ON_ERROR_STOP=1 -qAt <<SQL
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
\! pg_dump --format=custom --compress=0 --snapshot="\$SNAPSHOT" --file=$WORK/data/petakeu.dump && touch $WORK/dumped
\o $WORK/data/manifest
$MANIFEST;
COMMIT;
SQL
  [ -e "$WORK/dumped" ] || { log "The dump of the database broke off"; return 1; }
  rm "$WORK/dumped"
  read_dump "$WORK/data/petakeu.dump"
  [ -s "$WORK/data/manifest" ]
  cp /run/secrets/auth_secret "$WORK/data/auth_secret"
}

# To its end: the table of contents is at its beginning, and says nothing about the rest.
read_dump() { pg_restore --file=/dev/null "$1"; }

backup() {
  open_repository
  # A new server that is about to get its data back must not leave an empty backup as the latest one.
  in_use=$(psql -qAt -c 'SELECT EXISTS (SELECT 1 FROM users)')
  if [ "$in_use" != t ]; then
    log "Nobody has an account yet, so there is nothing to back up"
    exit $NOTHING_YET
  fi
  # The database first: files are written before the database mentions them, so none that it mentions is missing.
  rm -f "$WORK/dumped"
  dump
  restic backup --quiet --host "$SERVER" --tag petakeu --exclude /storage/.minio.sys/tmp "$WORK/data" /storage
  rm -rf "$WORK/data"
  if [ "${1:-}" = --keep-all ]; then return 0; fi
  # The numbers count for each server by itself.
  restic forget --quiet --tag petakeu --group-by host,tags --keep-within 3d --keep-daily "${BACKUP_KEEP_DAILY:-7}" --keep-weekly "${BACKUP_KEEP_WEEKLY:-5}" --keep-monthly "${BACKUP_KEEP_MONTHLY:-12}" --prune
  # Every Sunday a part of the data itself is read back.
  if [ "$(date +%u)" = 7 ]; then restic check --quiet --read-data-subset=5%; fi
}

child=
stopped=143
# Passed on to every program of the backup: restic then takes its lock away before it ends.
stop() {
  if [ -n "$child" ]; then
    kill -TERM "-$child" || true
    while kill -0 "-$child" 2> /dev/null; do sleep 0.2; done
  fi
  exit $stopped
}

run() {
  trap stop TERM INT
  log "Backup started"
  # A process of its own, not a function or a subshell: in the condition of an "if" those go on after a
  # step that failed, whatever "set -e" says, and the backup would count as a good one.
  result=0
  setsid "$0" steps "$@" &
  child=$!
  wait $child || result=$?
  child=
  case $result in
    0)
      touch "$WORK/last-success"
      record true ""
      log "Backup finished: $(find_id)"
      ;;
    "$NOTHING_YET") ;;
    *)
      record false "See the log of the container"
      log "Backup FAILED"
      return 1
      ;;
  esac
}

schedule() {
  # Being asked to stop is no failure of the container.
  stopped=0
  trap stop TERM INT
  # A first backup at once shows that the settings are right.
  if [ -z "$(find "$WORK/last-success" -mmin -1440 2> /dev/null)" ]; then run || true; fi
  while :; do
    now=$(date +%s)
    next=$(date -d "$(date +%Y-%m-%d) ${BACKUP_TIME:-02:30}" +%s)
    if [ "$next" -le "$now" ]; then next=$((next + 86400)); fi
    log "Next backup in $(((next - now) / 60)) minutes"
    sleep $((next - now)) &
    wait $!
    for pause in 900 3600 0; do
      if run; then break; fi
      sleep $pause &
      wait $!
    done
  done
}

short_id() { sed -n 's/.*"short_id":"\([0-9a-f]*\)".*/\1/p'; }

# "latest" moves with every backup, so whoever works with one asks for its ID first.
find_id() {
  if [ "${1:-latest}" != latest ]; then
    found=$(restic snapshots --json "$1" | short_id)
  else
    found=$(restic snapshots --json --tag petakeu --host "$SERVER" latest 2> /dev/null | short_id)
    # A new server has none of its own yet.
    [ -n "$found" ] || found=$(restic snapshots --json --tag petakeu latest 2> /dev/null | short_id)
  fi
  [ -n "$found" ] || { log "There is no such backup" >&2; return 1; }
  echo "$found"
}

show() {
  restic snapshots --compact "$1"
  manifest=$(restic dump "$1" "$WORK/data/manifest")
  echo "$manifest"
  case "$manifest" in *"demo 0"*) ;; *demo*) echo "The figures of this backup are INVENTED: it was made on a server with demo data" ;; esac
}

# The slow part, and nearly all that can go wrong, while Petakeu goes on.
prepare() {
  rm -rf "$WORK/restore"
  restic restore --quiet "$1:$WORK/data" --target "$WORK/restore"
  read_dump "$WORK/restore/petakeu.dump"
  dropdb --if-exists --force petakeu_restored
  createdb --template=template0 petakeu_restored
  pg_restore --exit-on-error --no-owner --no-privileges --dbname=petakeu_restored "$WORK/restore/petakeu.dump"
  psql -v ON_ERROR_STOP=1 -qAt -d petakeu_restored -c "$MANIFEST" > "$WORK/restore/found"
  awk 'NR == FNR { wanted[$1]; next } $1 in wanted' "$WORK/restore/manifest" "$WORK/restore/found" > "$WORK/restore/compared"
  if ! diff "$WORK/restore/manifest" "$WORK/restore/compared"; then
    log "The restored database differs from the backup"
    exit 1
  fi
  rm -rf "$WORK/restore"
  log "The database of the backup is ready, and has the same rows and sums"
}

swap() {
  former="petakeu_before_$(date +%Y%m%d%H%M%S)"
  # Both names change, or none.
  psql -v ON_ERROR_STOP=1 -q -d postgres <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('petakeu', 'petakeu_restored') \g /dev/null
BEGIN;
ALTER DATABASE petakeu RENAME TO $former;
ALTER DATABASE petakeu_restored RENAME TO petakeu;
COMMIT;
SQL
  log "Petakeu has the database of the backup. The former one is still there as $former"
}

case "${1:-schedule}" in
  schedule) schedule ;;
  run) shift; run "$@" ;;
  steps)
    shift
    only_one --nonblock
    backup "$@"
    ;;
  init) restic init ;;
  list) restic snapshots ;;
  find) find_id "${2:-latest}" ;;
  show) show "$(find_id "${2:-latest}")" ;;
  check) restic check --read-data ;;
  prepare) only_one; prepare "$2" ;;
  auth-secret) restic dump "$2" "$WORK/data/auth_secret" ;;
  # Files that came after the backup stay until the database is that of the backup: until then somebody may need them.
  files) only_one; restic restore --quiet "$2" --target / --include /storage ;;
  tidy) only_one; restic restore --quiet "$2" --target / --include /storage --delete ;;
  swap) only_one; swap ;;
  discard) dropdb --if-exists --force petakeu_restored; rm -rf "$WORK/restore" ;;
  new-password)
    new=/run/secrets/backup_password_new
    [ -s "$new" ] || { echo "$new is missing or empty" >&2; exit 1; }
    restic key passwd --new-password-file "$new"
    RESTIC_PASSWORD_FILE=$new restic cat config > /dev/null
    log "The backups open with the new password, and no longer with the one before"
    ;;
  unlock) restic unlock --remove-all ;;
  *)
    sed -n '2,15p' "$0" >&2
    exit 2
    ;;
esac
