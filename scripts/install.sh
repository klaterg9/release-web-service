#!/bin/bash
# One-shot server setup: everything that has to exist before the portal can start.
# After this, finish the rest in the browser: 관리 콘솔 › 초기 설정 (/admin/setup).
#
#   sudo scripts/install.sh --domain lab.example.com            # typical
#   sudo scripts/install.sh --domain lab.example.com --dry-run  # show what it would do
#
# Options
#   --domain NAME      public hostname of the portal (can also be set later in the console)
#   --data-size GB     size of the XFS data volume image to create (default 40)
#   --data-image PATH  where to put the volume image (default /var/lib/rws-xfs.img)
#   --skip-images      do not build the workspace images now (build later from the console)
#   --dry-run          print the steps, change nothing
#   -y, --yes          do not ask before changing Docker's data directory
#
# Safe to run again: every step checks what is already in place. See docs/install.ko.md.
set -euo pipefail

RWS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DOMAIN="" DATA_SIZE=40 DATA_IMG=/var/lib/rws-xfs.img SKIP_IMAGES=0 DRY=0 YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift ;;
    --data-size) DATA_SIZE="$2"; shift ;;
    --data-image) DATA_IMG="$2"; shift ;;
    --skip-images) SKIP_IMAGES=1 ;;
    --dry-run) DRY=1 ;;
    -y|--yes) YES=1 ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
info() { printf '   %s\n' "$*"; }
run()  { if [ "$DRY" = 1 ]; then printf '   [dry-run] %s\n' "$*"; else "$@"; fi; }
die()  { printf '\n\033[31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || [ "$DRY" = 1 ] || die "run as root: sudo $0 $*"
command -v apt-get >/dev/null || die "this script supports Debian/Ubuntu (apt). See docs/install.ko.md for manual steps."
[[ "$DATA_SIZE" =~ ^[0-9]+$ ]] || die "--data-size must be a number of GB"

# Settings already in .env win over defaults (DATA_MOUNT, PORT, ...).
if [ -f "$RWS_DIR/.env" ]; then set -a; . "$RWS_DIR/.env"; set +a; fi
# Settings from before the RWS rename (GWS_*) still count when the RWS_* name is unset.
for _v in $(compgen -A variable GWS_); do _n="RWS_${_v#GWS_}"; [ -n "${!_n+x}" ] || export "$_n=${!_v}"; done
DATA="${RWS_DATA_MOUNT:-/srv/rws-data}"
PORT="${RWS_PORT:-8100}"

# ---------------------------------------------------------------------------
say "1/9 packages (docker, nginx, python venv, xfsprogs)"
need=()
for pkg in docker.io nginx python3-venv xfsprogs curl; do
  dpkg -s "$pkg" >/dev/null 2>&1 || need+=("$pkg")
done
# docker-ce from Docker's own repository is fine too
if command -v docker >/dev/null; then need=("${need[@]/docker.io}"); fi
need=($(printf '%s\n' "${need[@]}" | grep -v '^$' || true))
if [ ${#need[@]} -gt 0 ]; then
  run apt-get update
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${need[@]}"
else
  info "already installed"
fi

# ---------------------------------------------------------------------------
say "2/9 data volume $DATA (XFS with project quota)"
fs=$(findmnt -no FSTYPE,OPTIONS --mountpoint "$DATA" 2>/dev/null || true)
if [[ "$fs" == xfs* ]] && [[ "$fs" =~ (prjquota|pquota) ]]; then
  info "already mounted: $fs"
elif [ -n "$fs" ]; then
  die "$DATA is mounted but not XFS with prjquota ($fs). Fix it by hand (docs/install.ko.md 2장)."
else
  if [ -e "$DATA_IMG" ]; then
    info "image $DATA_IMG exists, mounting it"
  else
    free_gb=$(( $(df --output=avail -k "$(dirname "$DATA_IMG")" | tail -1) / 1024 / 1024 ))
    [ "$free_gb" -gt "$DATA_SIZE" ] || die "not enough space for a ${DATA_SIZE}GB image in $(dirname "$DATA_IMG") (free ${free_gb}GB). Use --data-size or --data-image."
    run fallocate -l "${DATA_SIZE}G" "$DATA_IMG"
    run mkfs.xfs -q "$DATA_IMG"
  fi
  run mkdir -p "$DATA"
  if ! grep -qs " $DATA " /etc/fstab; then
    line="$DATA_IMG $DATA xfs loop,prjquota,discard,nofail 0 0"
    if [ "$DRY" = 1 ]; then info "[dry-run] append to /etc/fstab: $line"; else echo "$line" >> /etc/fstab; fi
  fi
  run systemctl daemon-reload
  run mount "$DATA"
fi
run mkdir -p "$DATA/app" "$DATA/homes" "$DATA/hostkeys"

# ---------------------------------------------------------------------------
say "3/9 Docker data on the volume (needed for per-account system disk limits)"
cur_root=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo "")
if [ "$cur_root" = "$DATA/docker" ]; then
  info "already $cur_root"
else
  n=$(docker ps -aq 2>/dev/null | wc -l || echo 0)
  info "Docker data is in '${cur_root:-?}'; moving it to $DATA/docker (existing containers/images there: $n will not be visible afterwards)"
  if [ "$n" -gt 0 ] && [ "$YES" != 1 ] && [ "$DRY" != 1 ]; then
    read -r -p "   continue? [y/N] " a; [ "$a" = y ] || [ "$a" = Y ] || die "stopped. Re-run with --yes to skip this question."
  fi
  if [ "$DRY" = 1 ]; then
    info "[dry-run] set data-root=$DATA/docker, storage-driver=overlay2, mtu=${RWS_NETWORK_MTU:-1400} in /etc/docker/daemon.json; restart docker"
  else
    mkdir -p /etc/docker
    python3 - "$DATA/docker" "${RWS_NETWORK_MTU:-1400}" <<'PY'
import json, os, sys
p = "/etc/docker/daemon.json"
d = json.load(open(p)) if os.path.exists(p) and os.path.getsize(p) else {}
d.update({"data-root": sys.argv[1], "storage-driver": "overlay2", "mtu": int(sys.argv[2])})
d.setdefault("log-driver", "json-file")
d.setdefault("log-opts", {"max-size": "10m", "max-file": "3"})
json.dump(d, open(p, "w"))
PY
    systemctl restart docker
  fi
fi

# ---------------------------------------------------------------------------
say "4/9 swap file (lets a workspace go over its memory limit briefly instead of being killed)"
SWAP_MB="${RWS_SWAP_MB:-2048}"
if [ "$SWAP_MB" = 0 ]; then
  info "skipped (RWS_SWAP_MB=0)"
elif [ "$(awk 'NR>1{n++} END{print n+0}' /proc/swaps)" -gt 0 ]; then
  info "swap already active: $(awk 'NR>1{printf "%s %dMB ", $1, $3/1024}' /proc/swaps)"
else
  free_mb=$(( $(df --output=avail -k / | tail -1) / 1024 ))
  if [ "$free_mb" -lt $(( SWAP_MB + 4096 )) ]; then
    info "not enough free space on / for a ${SWAP_MB}MB swap file (free ${free_mb}MB); skipped"
  else
    run fallocate -l "${SWAP_MB}M" /swap.rws
    run chmod 600 /swap.rws
    run mkswap /swap.rws
    run swapon /swap.rws
    if ! grep -qs '^/swap.rws ' /etc/fstab; then
      if [ "$DRY" = 1 ]; then info "[dry-run] append to /etc/fstab: /swap.rws none swap sw 0 0"; else echo "/swap.rws none swap sw 0 0" >> /etc/fstab; fi
    fi
  fi
fi
# Use swap only under real memory pressure (default 60 swaps much earlier).
if [ "$DRY" = 1 ]; then info "[dry-run] vm.swappiness=10 in /etc/sysctl.d/90-rws.conf"
else echo "vm.swappiness=10" > /etc/sysctl.d/90-rws.conf; sysctl -q -p /etc/sysctl.d/90-rws.conf; fi

# ---------------------------------------------------------------------------
say "5/9 Python environment"
if [ -x "$RWS_DIR/.venv/bin/uvicorn" ]; then
  info "already set up (.venv)"
else
  run python3 -m venv "$RWS_DIR/.venv"
fi
run "$RWS_DIR/.venv/bin/pip" install -q -r "$RWS_DIR/requirements.txt"

# ---------------------------------------------------------------------------
say "6/9 settings file (.env)"
if [ -f "$RWS_DIR/.env" ]; then
  info "keeping existing .env"
  [ -z "$DOMAIN" ] || info "note: --domain ignored because .env exists (change RWS_DOMAIN there or in the console)"
else
  [ -n "$DOMAIN" ] || DOMAIN=$(hostname -f 2>/dev/null || hostname)
  pw=$(python3 -c 'import secrets; print(secrets.token_urlsafe(9))')
  if [ "$DRY" = 1 ]; then
    info "[dry-run] create .env with RWS_DOMAIN=$DOMAIN and a random RWS_DEFAULT_PASSWORD"
  else
    sed -e "s#^RWS_DOMAIN=.*#RWS_DOMAIN=$DOMAIN#" -e "s#^RWS_DEFAULT_PASSWORD=.*#RWS_DEFAULT_PASSWORD=$pw#" \
      "$RWS_DIR/.env.example" > "$RWS_DIR/.env"
    chmod 600 "$RWS_DIR/.env"
    info "created .env (domain $DOMAIN). Student default password: $pw (change it in the console)"
  fi
fi

# ---------------------------------------------------------------------------
say "7/9 nginx site + systemd units"
run "$RWS_DIR/scripts/render-deploy.sh" --install

# ---------------------------------------------------------------------------
say "8/9 workspace images"
if [ "$SKIP_IMAGES" = 1 ]; then
  info "skipped (--skip-images): build them in the console › 초기 설정 › 이미지 빌드"
else
  BA=(--build-arg "BRAND=${RWS_BRAND:-RWS}" --build-arg "APT_MIRROR=${RWS_APT_MIRROR:-}" --build-arg "TZ=${RWS_TZ:-Asia/Seoul}")
  for t in basic codex; do
    if docker image inspect "rws-workspace:$t" >/dev/null 2>&1; then
      info "rws-workspace:$t exists"
    else
      info "building rws-workspace:$t (several minutes)"
      run docker build -q --target "$t" -t "rws-workspace:$t" "${BA[@]}" "$RWS_DIR/workspace"
    fi
  done
fi

# ---------------------------------------------------------------------------
say "9/9 start the portal"
run systemctl enable --now rws rws-codex-update.timer
if [ "$DRY" = 1 ]; then exit 0; fi
for _ in $(seq 1 30); do
  curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login" 2>/dev/null && break
  sleep 1
done
curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login" || die "the portal did not answer on 127.0.0.1:$PORT. Check: sudo tail -50 $DATA/app/rws.log"

pw=$(grep -ho "initial password: [^ ]*" "$DATA/app/rws.log" 2>/dev/null | tail -1 | cut -d' ' -f3 || true)
set -a; . "$RWS_DIR/.env"; set +a
cat <<EOF

$(printf '\033[32m')Done.$(printf '\033[0m') Open the portal and finish in 관리 콘솔 › 초기 설정:

   http://${RWS_DOMAIN:-<server address>}/admin/setup   (or https:// once TLS is set up)
   admin password: ${pw:-<set by RWS_ADMIN_PASSWORD, or see $DATA/app/rws.log>}

Still to do outside this server (docs/install.ko.md):
   - DNS: point ${RWS_DOMAIN:-your domain} at this server
   - HTTPS: a TLS gateway in front, or certbot on this nginx
   - firewall / router: open 80, 443 and the SSH ports shown in 초기 설정
EOF
