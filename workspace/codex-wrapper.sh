#!/bin/sh
# RWS: start Codex without the shared background app-server daemon by default.
#
# Since 0.166 a plain `codex` starts a separate daemon process (another full Codex, 150-400MB)
# and the TUI talks to it over a socket. In a 768MB workspace the daemon is the first thing the
# OOM killer picks, and the TUI is then left with "can't connect". `--no-daemon` runs the app
# server inside the same process instead.
#
# Opt out (e.g. to share one daemon between terminals): RWS_CODEX_DAEMON=1 codex ...
REAL=/usr/bin/codex

[ "${RWS_CODEX_DAEMON:-${GWS_CODEX_DAEMON:-0}}" = 1 ] && exec "$REAL" "$@"

# Already decided by the caller, or a mode that refuses --no-daemon.
for a in "$@"; do
  case "$a" in
    --no-daemon|--remote|--remote=*) exec "$REAL" "$@" ;;
  esac
done
case "${1:-}" in
  app-server|exec-server|remote-control|queue|update|completion|help|-h|--help|-V|--version)
    exec "$REAL" "$@" ;;
esac

exec "$REAL" --no-daemon "$@"
