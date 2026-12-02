#!/bin/bash
# Move an installation from the old GWS names to RWS (v1.1): data volume, Docker data root,
# systemd units, nginx files, images, network, project folder and .env keys.
#
#   sudo scripts/migrate-gws-to-rws.sh --dry-run   # show the steps, change nothing
#   sudo scripts/migrate-gws-to-rws.sh             # migrate (portal and workspaces stop for a few minutes)
#
# Student files, accounts and settings are kept. Workspace containers are removed and come back
# from their home directory on the next start (like '이미지 변경'): apt packages installed outside
# ~ are lost. Run it from the project folder of the new code; it moves .../gws to .../rws itself.
set -euo pipefail

SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OLD_MNT=/srv/gws-data NEW_MNT=/srv/rws-data
OLD_IMG=/var/lib/gws-xfs.img NEW_IMG=/var/lib/rws-xfs.img
DRY=0
case "${1:-}" in
  --dry-run) DRY=1 ;;
  "") ;;
  -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
  *) echo "unknown option: $1" >&2; exit 2 ;;
esac

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
info() { printf '   %s\n' "$*"; }
run()  { if [ "$DRY" = 1 ]; then printf '   [dry-run] %s\n' "$*"; else "$@"; fi; }
die()  { printf '\n\033[31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || [ "$DRY" = 1 ] || die "run as root: sudo $0"
[ -f "$SRC_DIR/deploy/rws.service.in" ] || die "$SRC_DIR does not have the RWS code (git pull first)"
mountpoint -q "$OLD_MNT" || [ -d "$NEW_MNT/app" ] || die "$OLD_MNT is not mounted and $NEW_MNT does not exist"

if [ "$(basename "$SRC_DIR")" = gws ]; then DST_DIR="$(dirname "$SRC_DIR")/rws"; else DST_DIR="$SRC_DIR"; fi
[ "$DST_DIR" = "$SRC_DIR" ] || [ ! -e "$DST_DIR" ] || die "$DST_DIR already exists"
OWNER="$(stat -c %U "$SRC_DIR")"

say "1/9 stop services"
for u in gws.service gws-codex-update.timer gws-codex-update.service; do
  systemctl list-unit-files "$u" >/dev/null 2>&1 && run systemctl disable --now "$u" 2>/dev/null || true
done

say "2/9 workspace containers (label gws=1)"
OLD_CONTAINERS="$(docker ps -aq --filter label=gws=1 || true)"
if [ -n "$OLD_CONTAINERS" ]; then
  info "removing $(echo "$OLD_CONTAINERS" | wc -l) container(s); homes stay in $OLD_MNT/homes"
  run docker rm -f $OLD_CONTAINERS
else
  info "none"
fi
docker network inspect gws-net >/dev/null 2>&1 && run docker network rm gws-net || true

say "3/9 Docker images"
for ref in $(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^gws-(workspace|custom):' || true); do
  new="rws-${ref#gws-}"
  info "$ref -> $new"
  run docker tag "$ref" "$new"
  run docker rmi "$ref" >/dev/null
done

say "4/9 stop Docker, move data volume $OLD_MNT -> $NEW_MNT"
run systemctl stop docker.service docker.socket
if mountpoint -q "$OLD_MNT"; then run umount "$OLD_MNT"; fi
if [ -f "$OLD_IMG" ] && [ ! -e "$NEW_IMG" ]; then run mv "$OLD_IMG" "$NEW_IMG"; fi
run sed -i "s#$OLD_IMG#$NEW_IMG#g; s#$OLD_MNT#$NEW_MNT#g" /etc/fstab
run mkdir -p "$NEW_MNT"
[ -d "$OLD_MNT" ] && run rmdir "$OLD_MNT" || true
run systemctl daemon-reload
run mount "$NEW_MNT"
if [ "$DRY" = 0 ]; then mountpoint -q "$NEW_MNT" || die "$NEW_MNT did not mount (check /etc/fstab)"; fi

say "5/9 app data files"
for f in "$NEW_MNT"/app/gws.db "$NEW_MNT"/app/gws.db-wal "$NEW_MNT"/app/gws.db-shm "$NEW_MNT"/app/gws.log; do
  [ "$DRY" = 1 ] || [ -e "$f" ] || continue
  run mv "$f" "${f/\/gws./\/rws.}"
done

say "6/9 Docker config, start Docker"
[ -f /etc/docker/daemon.json ] && run sed -i "s#$OLD_MNT#$NEW_MNT#g" /etc/docker/daemon.json
if [ -f /etc/systemd/system/docker.service.d/gws.conf ]; then
  run sed -i "s#$OLD_MNT#$NEW_MNT#g" /etc/systemd/system/docker.service.d/gws.conf
  run mv /etc/systemd/system/docker.service.d/gws.conf /etc/systemd/system/docker.service.d/rws.conf
fi
run systemctl daemon-reload
run systemctl start docker
# Firewall rules the control plane added for the old bridge (it adds them again for rws-br0).
if [ "$DRY" = 0 ]; then
  iptables-save -t filter | grep -E '^-A (INPUT|DOCKER-USER) .*gws-br0' | sed 's/^-A /-D /' | while read -r rule; do
    eval "iptables $rule" || true
  done
else
  info "[dry-run] delete INPUT/DOCKER-USER rules on gws-br0"
fi

say "7/9 database: image refs, web sessions"
DB="$NEW_MNT/app/rws.db"
run python3 - "$DB" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute("UPDATE images SET ref='rws-'||substr(ref,5) WHERE ref LIKE 'gws-workspace:%' OR ref LIKE 'gws-custom:%'")
c.execute("DELETE FROM sessions")   # cookie names changed; everyone logs in again
c.commit()
PY

say "8/9 project folder, .env, nginx, systemd"
if [ "$DST_DIR" != "$SRC_DIR" ]; then
  run mv "$SRC_DIR" "$DST_DIR"
  # virtualenv scripts carry the absolute path in their #! line and activate scripts
  if [ "$DRY" = 0 ] && [ -d "$DST_DIR/.venv/bin" ]; then
    grep -rlI "$SRC_DIR/.venv" "$DST_DIR/.venv/bin" | while read -r f; do sed -i "s#$SRC_DIR/.venv#$DST_DIR/.venv#g" "$f"; done
  else
    info "[dry-run] rewrite $SRC_DIR/.venv paths in $DST_DIR/.venv/bin"
  fi
fi
[ -f "$DST_DIR/.env" ] && run sed -i -E 's/^(#?)GWS_/\1RWS_/' "$DST_DIR/.env"
[ -d /etc/nginx/gws ] && [ ! -e /etc/nginx/rws ] && run mv /etc/nginx/gws /etc/nginx/rws
# the generated proxies.conf includes proxy_common.conf by absolute path
[ -f /etc/nginx/rws/proxies.conf ] || [ "$DRY" = 1 ] && run sed -i 's#/etc/nginx/gws/#/etc/nginx/rws/#g' /etc/nginx/rws/proxies.conf
run rm -f /etc/nginx/sites-enabled/gws
[ -f /etc/nginx/sites-available/gws ] && run mv /etc/nginx/sites-available/gws "/etc/nginx/sites-available/gws.pre-rws"
run rm -f /etc/systemd/system/gws.service /etc/systemd/system/gws-codex-update.service /etc/systemd/system/gws-codex-update.timer
run "$DST_DIR/scripts/render-deploy.sh" --install
run chown -R "$OWNER": "$DST_DIR/deploy/build"

say "9/9 start"
run systemctl enable --now rws.service rws-codex-update.timer
if [ "$DRY" = 0 ]; then
  port="$(grep -E '^RWS_PORT=' "$DST_DIR/.env" 2>/dev/null | cut -d= -f2)"; port="${port:-8100}"
  for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:$port/login" && break; sleep 1; done
  curl -fsS -o /dev/null "http://127.0.0.1:$port/login" && info "portal is up" || die "portal did not answer; see $NEW_MNT/app/rws.log"
fi
info "done. Project folder: $DST_DIR. Old nginx site kept as /etc/nginx/sites-available/gws.pre-rws"
info "approved accounts' workspaces are recreated on their next start (console 시작, or the student's 시작)."
