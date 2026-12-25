# shellcheck shell=sh
# For deploy.sh and restore.sh: the settings of the production stack, and how it is started.

settings=${ENV_FILE:-.env}

# setting NAME: from the environment, else from the file, as Compose does it. In single quotes everything
# is as it stands; otherwise $$ is one $, and without quotes a comment may follow.
setting() {
  eval "value=\${$1:-}"
  [ -n "$value" ] || value=$(sed -n "s/^$1=//p" "$settings" 2> /dev/null | tr -d '\r' | tail -n 1 | sed \
    -e "s/^'\([^']*\)'.*/\1/; t" -e 's/^"\([^"]*\)".*/\1/; t pairs' -e 's/[[:space:]]#.*//; s/[[:space:]]*$//' -e ': pairs' -e 's/\$\$/$/g')
  printf '%s' "$value"
}

# COMPOSE_FILE may name further files with changes of one's own.
files=$(setting COMPOSE_FILE)
compose() { COMPOSE_FILE=${files:-docker-compose.prod.yml} docker compose --env-file "$settings" "$@"; }

# First what visitors need, and waits for it. A backup, a dashboard or the browser for PDF reports that does not
# start must not keep Petakeu from running.
start() {
  compose up --detach --no-build --wait --wait-timeout 300 web api worker || return 1
  compose up --detach --no-build --remove-orphans || say "Not everything else starts: docker compose ps --all"
}
