#!/bin/sh
# Backs up the database and the stored files, encrypted, and brings them back.
#
#   petakeu-backup schedule          every day at BACKUP_TIME; the default
#   petakeu-backup run               once, now
#   petakeu-backup list              what there is
#   petakeu-backup show [ID]         what is in one of them: rows and sums
#   petakeu-backup check             read the repository and look for damage
#   petakeu-backup restore [ID]      replace database and files (see scripts/restore.sh)
#   petakeu-backup auth-secret [ID]  print the AUTH_SECRET that the backup was made with
#   petakeu-backup new-password      take /run/secrets/backup_password_new instead of the present one
#   petakeu-backup unlock            after one was cut off
set -eu

export RESTIC_REPOSITORY="${BACKUP_REPOSITORY:-/backups}"
export RESTIC_PASSWORD_FILE=/run/secrets/backup_password
export RESTIC_CACHE_DIR=/tmp/restic
export HOME=/tmp
export PGHOST=postgres PGUSER=petakeu PGDATABASE=petakeu
PGPASSWORD=$(cat /run/secrets/postgres_password)
export PGPASSWORD

WORK=/work
# The same name in every container, or each would look like another computer to restic.
FROM="--host petakeu --tag petakeu"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

# What must be the same after a restore.
MANIFEST="SELECT 'payments ' || COUNT(*) || ' ' || COALESCE(SUM(gross_amount), 0) FROM payments
UNION ALL SELECT 'targets ' || COUNT(*) || ' ' || COALESCE(SUM(target), 0) FROM revenue_targets
UNION ALL SELECT 'users ' || COUNT(*) FROM users
UNION ALL SELECT 'uploads ' || COUNT(*) FROM uploads
UNION ALL SELECT 'reports ' || COUNT(*) FROM report_jobs
UNION ALL SELECT 'audit ' || COUNT(*) FROM audit_logs
UNION ALL SELECT 'migrations ' || COUNT(*) FROM _migrations"

record() {
  psql -q -v ok="$1" -v detail="$2" <<'SQL' || log "The result could not be written to the database"
INSERT INTO backup_runs(ok, detail) VALUES (:'ok', :'detail');
SQL
}

dump() {
  rm -rf "$WORK/data"
  mkdir -p "$WORK/data"
  # Dump and manifest look at the same moment, whatever people do meanwhile.
  psql -v ON_ERROR_STOP=1 -qAt <<SQL
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
\! pg_dump --format=custom --compress=0 --snapshot="\$SNAPSHOT" --file=$WORK/data/petakeu.dump
\o $WORK/data/manifest
$MANIFEST;
COMMIT;
SQL
  # An incomplete file has no table of contents at its end that matches.
  pg_restore --list "$WORK/data/petakeu.dump" > /dev/null
  [ -s "$WORK/data/manifest" ]
  cp /run/secrets/auth_secret "$WORK/data/auth_secret"
}

NOTHING_YET=77

backup() {
  # 10: there is none yet. A wrong password or a disk that is away must not look like that.
  opened=0
  restic cat config > /dev/null || opened=$?
  case $opened in 0) ;; 10) restic init ;; *) return $opened ;; esac
  # A new server that is about to get its data back must not leave an empty backup as the latest one.
  in_use=$(psql -qAt -c 'SELECT EXISTS (SELECT 1 FROM users)')
  if [ "$in_use" != t ]; then
    log "Nobody has an account yet, so there is nothing to back up"
    exit $NOTHING_YET
  fi
  # The database first: files are written before the database mentions them, so none that it mentions is missing.
  dump
  # shellcheck disable=SC2086
  restic backup --quiet $FROM --exclude /storage/.minio.sys/tmp "$WORK/data" /storage
  rm -rf "$WORK/data"
  # shellcheck disable=SC2086
  restic forget --quiet $FROM --group-by host,tags --keep-within 3d --keep-daily "${BACKUP_KEEP_DAILY:-7}" --keep-weekly "${BACKUP_KEEP_WEEKLY:-5}" --keep-monthly "${BACKUP_KEEP_MONTHLY:-12}" --prune
  # Every Sunday a part of the data itself is read back.
  if [ "$(date +%u)" = 7 ]; then restic check --quiet --read-data-subset=5%; fi
}

run() {
  log "Backup started"
  # A process of its own, not a function or a subshell: in the condition of an "if" those go on after a
  # step that failed, whatever "set -e" says, and the backup would count as a good one.
  result=0
  "$0" steps 9> "$WORK/lock" || result=$?
  case $result in
    0)
      touch "$WORK/last-success"
      record true ""
      log "Backup finished: $(restic snapshots --latest 1 --compact --json | sed 's/.*"short_id":"\([0-9a-f]*\)".*/\1/')"
      ;;
    "$NOTHING_YET")
      # The container is well, but this was no backup.
      touch "$WORK/last-success"
      ;;
    *)
      record false "See the log of the container"
      log "Backup FAILED"
      return 1
      ;;
  esac
}

schedule() {
  trap 'exit 0' TERM INT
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

show() {
  restic snapshots --compact "$1"
  restic dump "$1" "$WORK/data/manifest"
}

restore() {
  snapshot=${1:-latest}
  log "Reading $snapshot"
  rm -rf "$WORK/data"
  restic restore --quiet "$snapshot" --target / --include "$WORK/data"
  # Next to the present database, which stays as it is until the new one is complete.
  dropdb --if-exists --force petakeu_restored
  createdb --template=template0 petakeu_restored
  pg_restore --exit-on-error --no-owner --dbname=petakeu_restored "$WORK/data/petakeu.dump"
  psql -v ON_ERROR_STOP=1 -qAt -d petakeu_restored -c "$MANIFEST" > "$WORK/restored"
  if ! diff "$WORK/data/manifest" "$WORK/restored"; then
    log "The restored database differs from the backup; nothing was replaced"
    exit 1
  fi
  log "Restored and compared:"
  cat "$WORK/restored"
  restic restore --quiet "$snapshot" --target / --include /storage --delete
  former="petakeu_before_$(date +%Y%m%d%H%M%S)"
  psql -v ON_ERROR_STOP=1 -q -d postgres <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'petakeu' \g /dev/null
ALTER DATABASE petakeu RENAME TO $former;
ALTER DATABASE petakeu_restored RENAME TO petakeu;
SQL
  rm -rf "$WORK/data" "$WORK/restored"
  log "Done. The former database is still there as $former"
}

case "${1:-schedule}" in
  schedule) schedule ;;
  run) run ;;
  steps)
    flock -n 9 || { log "Another backup is running"; exit 1; }
    backup
    ;;
  list) restic snapshots ;;
  show) show "${2:-latest}" ;;
  check) restic check --read-data ;;
  restore) restore "${2:-latest}" ;;
  auth-secret) restic dump "${2:-latest}" "$WORK/data/auth_secret" ;;
  new-password)
    new=/run/secrets/backup_password_new
    [ -s "$new" ] || { echo "$new is missing or empty" >&2; exit 1; }
    restic key passwd --new-password-file "$new"
    RESTIC_PASSWORD_FILE=$new restic cat config > /dev/null
    log "The backups open with the new password, and no longer with the one before"
    ;;
  unlock) restic unlock ;;
  *)
    sed -n '2,13p' "$0" >&2
    exit 2
    ;;
esac
