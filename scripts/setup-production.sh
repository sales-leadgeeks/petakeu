#!/bin/sh
# Prepares the settings and secrets of docker-compose.prod.yml:
#
#   scripts/setup-production.sh petakeu.example.go.id
#
# Makes `secrets/` with random values and `.env` with the address of the site.
# Nothing that exists is changed, so it is safe to run again, and right to do so
# after an update that needs a new secret.
set -eu

host=${1:-}
case "$host" in
  "" | -* | *[!a-zA-Z0-9.:-]*)
    echo "Usage: $0 <host name of the site, such as petakeu.example.go.id>" >&2
    exit 2
    ;;
esac
cd "$(dirname "$0")/.."
command -v openssl > /dev/null || { echo "openssl is missing. Install it first" >&2; exit 1; }
. scripts/lib/production.sh

dir=$(setting SECRETS_DIR)
dir=${dir:-secrets}
umask 077
mkdir -p "$dir"

random() { openssl rand -hex "$1"; }
# Only root and you can enter the directory. The files themselves must be
# readable, because each container runs as a user of its own.
put() {
  # Under another name first: one that is cut off halfway would be kept as it is for good.
  printf '%s' "$2" > "$dir/.$1.new"
  chmod 444 "$dir/.$1.new"
  mv -f "$dir/.$1.new" "$dir/$1"
  echo "made $dir/$1"
}
# An empty one was never written completely.
secret() { [ -s "$dir/$1" ] || put "$1" "$(random 32)"; }
# Empty means not used.
optional() { [ -e "$dir/$1" ] || put "$1" ""; }

secret postgres_password
secret storage_password
secret auth_secret
secret metrics_token
secret backup_password
secret grafana_password
optional auth_secret_previous
optional smtp_password
optional oidc_client_secret
optional backup_storage_key

if [ -e "$settings" ]; then
  echo "kept $settings as it is"
else
  # Visitors over IPv6 have addresses of their own only when the network of the containers knows it.
  ipv6=false
  if ip -6 addr show scope global 2> /dev/null | grep -q inet6; then ipv6=true; fi
  cat > "$settings" <<EOF
# Settings of docker-compose.prod.yml. All of them are in docs/environment-variables.md.
COMPOSE_FILE=docker-compose.prod.yml
SITE_ADDRESS=$host
APP_PUBLIC_URL=https://$host
SERVER_ID=petakeu-$(random 4)
IPV6=$ipv6
EOF
  echo "made $settings"
fi

echo
echo "Keep a copy of $dir/backup_password somewhere else, such as a password manager."
echo "Without it nobody can read the backups, and with it nothing else is needed."
