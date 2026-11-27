#!/bin/bash
# Render deploy/*.in templates with this installation's settings.
#
#   scripts/render-deploy.sh             # write rendered files to deploy/build/ (review them)
#   sudo scripts/render-deploy.sh --install   # ...and copy them into /etc, then reload
#
# Settings come from .env at the project root (see .env.example); unset ones use defaults.
set -euo pipefail

GWS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$GWS_DIR/.env" ]; then set -a; . "$GWS_DIR/.env"; set +a; fi

: "${GWS_PORT:=8100}"
: "${GWS_DATA_MOUNT:=/srv/gws-data}"
: "${GWS_NGINX_PROXY_CONF:=/etc/nginx/gws/proxies.conf}"
: "${GWS_NGINX_PROXY_LOG:=/var/log/nginx/gws_proxy.log}"
: "${GWS_IMAGE_UPLOAD_MAX_MB:=8192}"
: "${GWS_FORWARDED_PROTO:=auto}"   # auto = what the visitor used; https/http to force one
PROTO="$GWS_FORWARDED_PROTO"; [ "$PROTO" = auto ] && PROTO='$gws_proto'
NGINX_DIR="$(dirname "$GWS_NGINX_PROXY_CONF")"

OUT="$GWS_DIR/deploy/build"
mkdir -p "$OUT"
render() {
  sed -e "s#@GWS_DIR@#$GWS_DIR#g" \
      -e "s#@GWS_PORT@#$GWS_PORT#g" \
      -e "s#@GWS_DATA_MOUNT@#$GWS_DATA_MOUNT#g" \
      -e "s#@GWS_NGINX_PROXY_CONF@#$GWS_NGINX_PROXY_CONF#g" \
      -e "s#@GWS_NGINX_PROXY_LOG@#$GWS_NGINX_PROXY_LOG#g" \
      -e "s#@GWS_FORWARDED_PROTO@#$PROTO#g" \
      -e "s#@GWS_IMAGE_UPLOAD_MAX_MB@#$GWS_IMAGE_UPLOAD_MAX_MB#g" \
      "$1" > "$2"
}
render "$GWS_DIR/deploy/gws.service.in"              "$OUT/gws.service"
render "$GWS_DIR/deploy/gws-codex-update.service.in" "$OUT/gws-codex-update.service"
render "$GWS_DIR/deploy/nginx-site.conf.in"          "$OUT/nginx-site.conf"
render "$GWS_DIR/deploy/proxy_common.conf.in"        "$OUT/proxy_common.conf"
cp "$GWS_DIR/deploy/gws-codex-update.timer" "$OUT/"
echo "rendered into $OUT"

# --check: exit 0 when the installed files already match what would be installed (used by the console)
if [ "${1:-}" = "--check" ]; then
  same() { [ -f "$2" ] && cmp -s "$1" "$2"; }
  same "$OUT/gws.service" /etc/systemd/system/gws.service \
    && same "$OUT/gws-codex-update.service" /etc/systemd/system/gws-codex-update.service \
    && same "$OUT/gws-codex-update.timer" /etc/systemd/system/gws-codex-update.timer \
    && same "$OUT/proxy_common.conf" "$NGINX_DIR/proxy_common.conf" \
    && same "$OUT/nginx-site.conf" /etc/nginx/sites-available/gws
  exit $?
fi

[ "${1:-}" = "--install" ] || exit 0
[ "$(id -u)" = 0 ] || { echo "--install needs root (sudo)" >&2; exit 1; }

# Back up what is there, install, and put the old files back if nginx rejects the new config.
BK="$(mktemp -d)"
TARGETS="/etc/systemd/system/gws.service /etc/systemd/system/gws-codex-update.service /etc/systemd/system/gws-codex-update.timer $NGINX_DIR/proxy_common.conf /etc/nginx/sites-available/gws"
for t in $TARGETS; do [ -f "$t" ] && cp -a "$t" "$BK/$(echo "$t" | tr / _)"; done
restore() {
  for t in $TARGETS; do
    b="$BK/$(echo "$t" | tr / _)"
    if [ -f "$b" ]; then cp -a "$b" "$t"; else rm -f "$t"; fi
  done
}
install -m 644 "$OUT/gws.service" "$OUT/gws-codex-update.service" "$OUT/gws-codex-update.timer" /etc/systemd/system/
mkdir -p "$NGINX_DIR"
install -m 644 "$OUT/proxy_common.conf" "$NGINX_DIR/proxy_common.conf"
[ -f "$GWS_NGINX_PROXY_CONF" ] || : > "$GWS_NGINX_PROXY_CONF"
install -m 644 "$OUT/nginx-site.conf" /etc/nginx/sites-available/gws
ln -sf /etc/nginx/sites-available/gws /etc/nginx/sites-enabled/gws
# the stock site also claims default_server on port 80
[ -L /etc/nginx/sites-enabled/default ] && rm -f /etc/nginx/sites-enabled/default
if ! nginx -t 2>&1; then
  echo "nginx rejected the new config; previous files restored" >&2
  restore; rm -rf "$BK"; exit 1
fi
rm -rf "$BK"
systemctl daemon-reload
systemctl reload nginx
echo "installed. start with: sudo systemctl enable --now gws gws-codex-update.timer"
