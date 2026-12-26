#!/bin/sh
# PostgreSQL cannot open the files of another major version. Says so before anything is touched.
set -eu
if [ -s /var/lib/postgresql/PG_VERSION ]; then
  echo "This volume holds a database of PostgreSQL $(cat /var/lib/postgresql/PG_VERSION), and this image has $PG_MAJOR. Nothing was changed. docs/upgrading.md says how to bring it over" >&2
  exit 1
fi
exec docker-entrypoint.sh "$@"
