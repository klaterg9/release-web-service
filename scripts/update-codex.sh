#!/bin/bash
# Rebuild gws-workspace:codex when a newer Codex CLI is on npm.
#
#   sudo scripts/update-codex.sh            # build a new image if npm `latest` is newer
#   sudo scripts/update-codex.sh --force    # rebuild even if the version is the same
#   sudo scripts/update-codex.sh --apply    # ...then recreate idle codex workspaces on the new image
#
# Run daily by gws-codex-update.timer (deploy/). A candidate image is smoke-tested before it is
# tagged; the previous image stays as gws-workspace:codex-prev for rollback:
#   sudo docker tag gws-workspace:codex-prev gws-workspace:codex
#
# --apply recreates (keeps the home directory) only workspaces still on an older image that have
# no SSH session open. Recreating resets the container's system area: anything installed with
# `sudo apt` is gone, files under ~ stay. Without --apply, workspaces pick the new image up when
# the console recreates or resets them.
set -euo pipefail

GWS="$(cd "$(dirname "$0")/.." && pwd)"
IMG=gws-workspace:codex
CAND=gws-workspace:codex-candidate
PREV=gws-workspace:codex-prev
if [ -f "$GWS/.env" ]; then set -a; . "$GWS/.env"; set +a; fi
LOG="${GWS_DATA_MOUNT:-/srv/gws-data}/app/codex-update.log"

FORCE=0
APPLY=0
for a in "$@"; do
  case "$a" in
    --force) FORCE=1 ;;
    --apply) APPLY=1 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
exec >>"$LOG" 2> >(tee -a "$LOG" >&2)
log() { echo "$(date '+%F %T') $*"; }

exec 9>/run/gws-codex-update.lock
flock -n 9 || { log "another update is running"; exit 0; }

image_version() {
  docker run --rm --entrypoint cat "$1" /opt/codex-release/codex-package.json 2>/dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])' 2>/dev/null || echo none
}

latest=$(docker run --rm --entrypoint npm "$IMG" view @openai/codex@latest version 2>/dev/null | tail -1 || true)
if ! [[ "$latest" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  log "could not read the latest version from npm (got '$latest')"
  exit 1
fi
current=$(image_version "$IMG")
log "image $IMG has codex $current, npm latest is $latest"

if [ "$current" != "$latest" ] || [ "$FORCE" = 1 ]; then
  log "building $CAND with codex $latest"
  if ! docker build --target codex --build-arg CODEX_VERSION="$latest" --build-arg BRAND="${GWS_BRAND:-RWS}" --build-arg APT_MIRROR="${GWS_APT_MIRROR:-}" --build-arg TZ="${GWS_TZ:-Asia/Seoul}" -t "$CAND" "$GWS/workspace" >/tmp/gws-codex-build.log 2>&1; then
    log "build failed:"; tail -20 /tmp/gws-codex-build.log; exit 1
  fi

  # Smoke test: right version, image copy for the app present, wrapper's --no-daemon accepted.
  got=$(image_version "$CAND")
  if [ "$got" != "$latest" ] \
     || ! docker run --rm --entrypoint sh "$CAND" -c 'test -x /opt/codex-release/bin/codex && codex features list >/dev/null' >/tmp/gws-codex-smoke.log 2>&1; then
    log "smoke test failed (version '$got'):"; tail -20 /tmp/gws-codex-smoke.log
    docker rmi "$CAND" >/dev/null 2>&1 || true
    exit 1
  fi

  docker image inspect "$IMG" >/dev/null 2>&1 && docker tag "$IMG" "$PREV"
  docker tag "$CAND" "$IMG"
  docker rmi "$CAND" >/dev/null
  docker image prune -f >/dev/null
  log "tagged $IMG with codex $latest (previous image kept as $PREV)"
fi

[ "$APPLY" = 1 ] || exit 0

new_id=$(docker image inspect "$IMG" --format '{{.Id}}')
for name in $(docker ps -a --filter label=gws=1 --format '{{.Names}}'); do
  u=${name#gws-}
  [ "$(docker inspect "$name" --format '{{.Config.Image}}')" = "$IMG" ] || continue
  [ "$(docker inspect "$name" --format '{{.Image}}')" = "$new_id" ] && continue
  status=$(docker inspect "$name" --format '{{.State.Status}}')
  if [ "$status" = running ] && docker exec "$name" pgrep -f "^sshd: $u" >/dev/null 2>&1; then
    log "$u: SSH session open, left on the old image for now"
    continue
  fi
  start_after=False
  [ "$status" = running ] && start_after=True
  if (cd "$GWS" && .venv/bin/python -c "from app import docker_mgr; docker_mgr.recreate('$u', start_after=$start_after)"); then
    log "$u: recreated on the new image ($status)"
  else
    log "$u: recreate failed"
  fi
done
