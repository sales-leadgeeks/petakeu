#!/bin/sh
# Builds the images of docker-compose.prod.yml as one version, looks for known
# holes in them, and lists what is inside:
#
#   scripts/release-images.sh v1.3.0          build, scan, list
#   scripts/release-images.sh --push v1.3.0   and push exactly those images
#
# Results go to release/. A hole that has a fix, and is high or critical, ends
# the release: build again, which brings in the fixes of the system packages, or
# raise the pinned version. .trivyignore names exceptions, each with a reason.
set -eu
cd "$(dirname "$0")/.."

push=0
if [ "${1:-}" = --push ]; then push=1; shift; fi
version=${1:-}
case "$version" in
  v[0-9]*) ;;
  *) sed -n '2,11p' "$0" >&2; exit 2 ;;
esac

TRIVY=aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36
export PETAKEU_VERSION="$version"
PETAKEU_REVISION=$(git rev-parse HEAD)
export PETAKEU_REVISION
# Only for reading the file; nothing is started.
export APP_PUBLIC_URL=https://petakeu.invalid
compose() { docker compose --env-file /dev/null --file docker-compose.prod.yml --profile restore "$@"; }
trivy() {
  # shellcheck disable=SC2086
  docker run --rm --volume /var/run/docker.sock:/var/run/docker.sock --volume petakeu-trivy:/root/.cache \
    --volume "$PWD/.trivyignore:/.trivyignore:ro" ${TRIVY_DOCKER_OPTIONS:-} "$TRIVY" "$@"
}

rm -rf release
mkdir release
[ "${RELEASE_SKIP_BUILD:-0}" = 1 ] || compose build --pull

compose config --images | grep '/petakeu-' | sort -u > release/names
found=0
while read -r image; do
  name=$(basename "${image%:*}")
  echo "== $image"
  trivy image --quiet --ignorefile /.trivyignore --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 "$image" < /dev/null || found=1
  trivy image --quiet --format spdx-json "$image" < /dev/null > "release/$name.spdx.json"
done < release/names
[ $found = 0 ] || { echo "Nothing was pushed: fix the holes above first" >&2; exit 1; }

if [ $push = 1 ]; then
  while read -r image; do
    docker push --quiet "$image"
    docker image inspect --format '{{join .RepoDigests "\n"}}' "$image" | grep "^${image%:*}@" >> release/images.txt
  done < release/names
  echo "Pushed:"
  cat release/images.txt
fi
rm release/names
