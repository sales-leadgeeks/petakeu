#!/bin/sh
# Prepares the settings and secrets of docker-compose.prod.yml:
#
#   scripts/setup-production.sh petakeu.example.go.id
#
# Makes `secrets/` with random values and `.env` with the address of the site.
# Nothing that exists is changed, so it is safe to run again.
set -eu

host=${1:-}
case "$host" in
  "" | -* | *[!a-zA-Z0-9.:-]*)
    echo "Usage: $0 <host name of the site, such as petakeu.example.go.id>" >&2
    exit 2
    ;;
esac
cd "$(dirname "$0")/.."

dir=${SECRETS_DIR:-secrets}
umask 077
mkdir -p "$dir"

# Only root and you can enter the directory. The files themselves must be
# readable, because each container runs as a user of its own.
secret() {
  if [ ! -e "$dir/$1" ]; then
    printf '%s' "$2" > "$dir/$1"
    echo "made $dir/$1"
  fi
  chmod 444 "$dir/$1"
}
random() { openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_'; }

secret postgres_password "$(random)"
secret storage_password "$(random)"
secret auth_secret "$(random)"
secret metrics_token "$(random)"
secret backup_password "$(random)"
secret grafana_password "$(random)"
# Empty means not used.
secret auth_secret_previous ""
secret smtp_password ""
secret oidc_client_secret ""

settings=${ENV_FILE:-.env}
if [ -e "$settings" ]; then
  echo "kept $settings as it is"
else
  cat > "$settings" <<EOF
# Settings of docker-compose.prod.yml. All of them are in docs/environment-variables.md.
SITE_ADDRESS=$host
APP_PUBLIC_URL=https://$host
EOF
  echo "made $settings"
fi

echo
echo "Keep a copy of $dir/backup_password somewhere else, such as a password manager."
echo "Without it nobody can read the backups, and with it nothing else is needed."
