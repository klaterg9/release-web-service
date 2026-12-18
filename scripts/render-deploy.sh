#!/bin/bash
# Render deploy/*.in templates with this installation's settings.
#
#   scripts/render-deploy.sh             # write rendered files to deploy/build/ (review them)
#   sudo scripts/render-deploy.sh --install   # ...and copy them into /etc, then reload
#
# Settings come from .env at the project root (see .env.example); unset ones use defaults.
set -euo pipefail

RWS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$RWS_DIR/.env" ]; then set -a; . "$RWS_DIR/.env"; set +a; fi
# Settings from before the RWS rename (GWS_*) still count when the RWS_* name is unset.
for _v in $(compgen -A variable GWS_); do _n="RWS_${_v#GWS_}"; [ -n "${!_n+x}" ] || export "$_n=${!_v}"; done

: "${RWS_PORT:=8100}"
: "${RWS_DATA_MOUNT:=/srv/rws-data}"
: "${RWS_NGINX_PROXY_CONF:=/etc/nginx/rws/proxies.conf}"
: "${RWS_NGINX_PROXY_LOG:=/var/log/nginx/rws_proxy.log}"
: "${RWS_IMAGE_UPLOAD_MAX_MB:=8192}"
: "${RWS_TZ:=Asia/Seoul}"         # Codex update timer runs at 04:30 in this zone
: "${RWS_FORWARDED_PROTO:=auto}"   # auto = what the visitor used; https/http to force one
PROTO="$RWS_FORWARDED_PROTO"; [ "$PROTO" = auto ] && PROTO='$rws_proto'
NGINX_DIR="$(dirname "$RWS_NGINX_PROXY_CONF")"

OUT="$RWS_DIR/deploy/build"
mkdir -p "$OUT"
render() {
  sed -e "s#@RWS_DIR@#$RWS_DIR#g" \
      -e "s#@RWS_PORT@#$RWS_PORT#g" \
      -e "s#@RWS_DATA_MOUNT@#$RWS_DATA_MOUNT#g" \
      -e "s#@RWS_NGINX_PROXY_CONF@#$RWS_NGINX_PROXY_CONF#g" \
      -e "s#@RWS_NGINX_PROXY_LOG@#$RWS_NGINX_PROXY_LOG#g" \
      -e "s#@RWS_FORWARDED_PROTO@#$PROTO#g" \
      -e "s#@RWS_IMAGE_UPLOAD_MAX_MB@#$RWS_IMAGE_UPLOAD_MAX_MB#g" \
      -e "s#@RWS_TZ@#$RWS_TZ#g" \
      "$1" > "$2"
}
render "$RWS_DIR/deploy/rws.service.in"              "$OUT/rws.service"
render "$RWS_DIR/deploy/rws-codex-update.service.in" "$OUT/rws-codex-update.service"
render "$RWS_DIR/deploy/nginx-site.conf.in"          "$OUT/nginx-site.conf"
render "$RWS_DIR/deploy/proxy_common.conf.in"        "$OUT/proxy_common.conf"
render "$RWS_DIR/deploy/rws-codex-update.timer.in"   "$OUT/rws-codex-update.timer"
echo "rendered into $OUT"

# --check: exit 0 when the installed files already match what would be installed (used by the console)
if [ "${1:-}" = "--check" ]; then
  same() { [ -f "$2" ] && cmp -s "$1" "$2"; }
  same "$OUT/rws.service" /etc/systemd/system/rws.service \
    && same "$OUT/rws-codex-update.service" /etc/systemd/system/rws-codex-update.service \
    && same "$OUT/rws-codex-update.timer" /etc/systemd/system/rws-codex-update.timer \
    && same "$OUT/proxy_common.conf" "$NGINX_DIR/proxy_common.conf" \
    && same "$OUT/nginx-site.conf" /etc/nginx/sites-available/rws
  exit $?
fi

[ "${1:-}" = "--install" ] || exit 0
[ "$(id -u)" = 0 ] || { echo "--install needs root (sudo)" >&2; exit 1; }

# Back up what is there, install, and put the old files back if nginx rejects the new config.
BK="$(mktemp -d)"
TARGETS="/etc/systemd/system/rws.service /etc/systemd/system/rws-codex-update.service /etc/systemd/system/rws-codex-update.timer $NGINX_DIR/proxy_common.conf /etc/nginx/sites-available/rws"
for t in $TARGETS; do [ -f "$t" ] && cp -a "$t" "$BK/$(echo "$t" | tr / _)"; done
restore() {
  for t in $TARGETS; do
    b="$BK/$(echo "$t" | tr / _)"
    if [ -f "$b" ]; then cp -a "$b" "$t"; else rm -f "$t"; fi
  done
}
install -m 644 "$OUT/rws.service" "$OUT/rws-codex-update.service" "$OUT/rws-codex-update.timer" /etc/systemd/system/
mkdir -p "$NGINX_DIR"
install -m 644 "$OUT/proxy_common.conf" "$NGINX_DIR/proxy_common.conf"
[ -f "$RWS_NGINX_PROXY_CONF" ] || : > "$RWS_NGINX_PROXY_CONF"
install -m 644 "$OUT/nginx-site.conf" /etc/nginx/sites-available/rws
ln -sf /etc/nginx/sites-available/rws /etc/nginx/sites-enabled/rws
# the stock site also claims default_server on port 80
[ -L /etc/nginx/sites-enabled/default ] && rm -f /etc/nginx/sites-enabled/default
if ! nginx -t 2>&1; then
  echo "nginx rejected the new config; previous files restored" >&2
  restore; rm -rf "$BK"; exit 1
fi
rm -rf "$BK"
systemctl daemon-reload
systemctl reload nginx
echo "installed. start with: sudo systemctl enable --now rws rws-codex-update.timer"
