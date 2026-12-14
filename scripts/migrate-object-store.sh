#!/usr/bin/env bash
# Copy the lake's objects from the old object store's volume into the new one,
# once, after upgrading to the release that runs SeaweedFS.
#
# Until that release the Compose `minio` service ran SILO (a fork of MinIO)
# on the volume `lake-data`. SeaweedFS keeps its data in `object-data` and
# cannot read SILO's format, so tables written before the upgrade are not
# visible until their files are copied. This script:
#
#   1. starts SILO once more, on the old volume, under a name of its own;
#   2. copies every bucket and object into the new store with rclone (MIT);
#   3. compares every object, byte for byte unless --quick;
#   4. stops that SILO and removes its container.
#
# The old volume is kept as it was: nothing deletes it, and running the script
# again copies only what is missing. Run it from the directory that holds
# docker-compose.yml and .env, with the stack up:
#
#   bash scripts/migrate-object-store.sh [--project NAME] [--quick] [--dry-run]
#
# --project  the Compose project name (default: COMPOSE_PROJECT_NAME, then the
#            directory's name, as Compose itself chooses it)
# --quick    compare sizes and checksums instead of reading every byte back
# --dry-run  say what would be copied, change nothing
set -euo pipefail
# Git Bash on Windows rewrites arguments that look like paths (`-v name:/data`
# would reach Docker as a Windows path); the docker CLI must get them as written.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

SILO_IMAGE="pgsty/silo:RELEASE.2026-10-26T00-00-00Z@sha256:7bb2aff6b89efe1cb1303c10fc21d579447434ed06649ac9ec05a5e2dbf30ad7"
RCLONE_IMAGE="rclone/rclone:1.76.0@sha256:7cbeec24a44f206067597c0368be4de90ae19a64d5113c7d1938bd737a81e466"
OLD_NAME="agentswarms-old-object-store"

say() { printf '==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

PROJECT="${COMPOSE_PROJECT_NAME:-}"
QUICK=0
DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT="${2:?--project needs a name}"; shift 2 ;;
    --quick) QUICK=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done
if [ -z "$PROJECT" ]; then
  # Compose's own default: the directory's name, lowercased, with anything
  # but letters, digits, dashes and underscores removed.
  PROJECT="$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
fi

# The lake's keys: from the environment, else from .env (the script reads the
# two values it needs and prints neither).
env_value() {
  local v="${!1:-}"
  if [ -z "$v" ] && [ -f .env ]; then
    v="$(grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
  fi
  printf '%s' "$v"
}
KEY_ID="$(env_value LAKEHOUSE_S3_KEY_ID)"; KEY_ID="${KEY_ID:-agentswarms}"
SECRET="$(env_value LAKEHOUSE_S3_SECRET)"; SECRET="${SECRET:-agentswarms-lake-dev}"

OLD_VOLUME="${PROJECT}_lake-data"
NET="${PROJECT}_default"

docker volume inspect "$OLD_VOLUME" >/dev/null 2>&1 ||
  { say "No volume $OLD_VOLUME: this install never ran the old store, so there is nothing to copy."; exit 0; }
docker network inspect "$NET" >/dev/null 2>&1 ||
  die "network $NET not found: start the stack first (docker compose up -d), or pass --project"
store="$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.docker.compose.service=minio | head -1)"
[ -n "$store" ] || die "the minio service of project $PROJECT is not running: docker compose up -d minio"
if docker exec "$store" sh -c 'command -v mc' >/dev/null 2>&1; then
  die "the minio service still runs the old store; upgrade first (docker compose pull && docker compose up -d), then run this"
fi

# Credentials go to the containers in a file only this user can read, never
# on a command line where `ps` would show them.
# In this directory, not /tmp: the docker CLI on Windows cannot open a Git Bash
# /tmp path. Readable by this user alone, and removed on exit.
creds="$(mktemp ./.migrate-object-store.XXXXXX)"
cleanup() {
  docker rm -f "$OLD_NAME" >/dev/null 2>&1 || true
  rm -f -- "$creds"
}
trap cleanup EXIT
chmod 600 "$creds"
cat > "$creds" <<EOF
MINIO_ROOT_USER=$KEY_ID
MINIO_ROOT_PASSWORD=$SECRET
RCLONE_CONFIG_OLD_TYPE=s3
RCLONE_CONFIG_OLD_PROVIDER=Minio
RCLONE_CONFIG_OLD_ENDPOINT=http://$OLD_NAME:9000
RCLONE_CONFIG_OLD_ACCESS_KEY_ID=$KEY_ID
RCLONE_CONFIG_OLD_SECRET_ACCESS_KEY=$SECRET
RCLONE_CONFIG_NEW_TYPE=s3
RCLONE_CONFIG_NEW_PROVIDER=SeaweedFS
RCLONE_CONFIG_NEW_ENDPOINT=http://minio:9000
RCLONE_CONFIG_NEW_ACCESS_KEY_ID=$KEY_ID
RCLONE_CONFIG_NEW_SECRET_ACCESS_KEY=$SECRET
EOF

say "Starting the old store on $OLD_VOLUME (as $OLD_NAME)"
docker rm -f "$OLD_NAME" >/dev/null 2>&1 || true
docker run -d --name "$OLD_NAME" --network "$NET" --env-file "$creds" \
  -v "$OLD_VOLUME:/data" "$SILO_IMAGE" server /data >/dev/null
for _ in $(seq 1 60); do
  docker exec "$OLD_NAME" mc ready local >/dev/null 2>&1 && break
  sleep 2
done
docker exec "$OLD_NAME" mc ready local >/dev/null 2>&1 || die "the old store did not start on $OLD_VOLUME"

rclone() {
  docker run --rm --network "$NET" --env-file "$creds" "$RCLONE_IMAGE" "$@"
}

say "What the old store holds"
rclone size old: || die "could not list the old store"

if [ "$DRY" -eq 1 ]; then
  say "Dry run: what would be copied"
  rclone copy old: new: --dry-run
  exit 0
fi

say "Copying every bucket into the new store"
rclone copy old: new: --checksum --transfers 4 --stats 30s --stats-one-line

if [ "$QUICK" -eq 1 ]; then
  say "Comparing sizes and checksums"
  rclone check old: new: --one-way
else
  say "Comparing every object, byte for byte"
  rclone check old: new: --one-way --download
fi

say "Copied and checked. The old volume $OLD_VOLUME is kept; once the lakehouse"
say "reads its tables, you may remove it with: docker volume rm $OLD_VOLUME"
