#!/bin/bash
# Workspace container entrypoint: provisions the student account, then runs sshd.
set -e
U="${RWS_USER:-${GWS_USER:?RWS_USER required}}"
UID_="${RWS_UID:-${GWS_UID:-2000}}"
H="/home/$U"

# Host keys live on a bind mount so they survive reset/recreation.
[ -f /etc/ssh/rws_keys/ssh_host_ed25519_key ] || ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/rws_keys/ssh_host_ed25519_key
[ -f /etc/ssh/rws_keys/ssh_host_rsa_key ] || ssh-keygen -q -t rsa -b 3072 -N '' -f /etc/ssh/rws_keys/ssh_host_rsa_key

if ! id "$U" >/dev/null 2>&1; then
  groupadd -g "$UID_" "$U"
  useradd -M -u "$UID_" -g "$UID_" -d "$H" -s /bin/bash -G sudo "$U"
fi
if [ ! -f "$H/.bashrc" ]; then
  cp -rT /etc/skel "$H"
fi
chown "$UID_:$UID_" "$H"
chown -R "$UID_:$UID_" "$H/.bashrc" "$H/.profile" "$H/.npmrc" 2>/dev/null || true
chmod 750 "$H"
echo "$U" > /etc/hostname 2>/dev/null || true

if [ -d /opt/codex-release ]; then
  # The Codex app otherwise downloads its own ~440MB copy of this same build into the home dir
  # (half the quota, plus page cache charged to the memory limit). Point it at the image's copy.
  ver=$(jq -r '.version + "-" + .target' /opt/codex-release/codex-package.json)
  D="$H/.codex/packages/app-server-daemon"
  R="$D/releases/$ver"
  if [ ! -L "$R" ]; then
    rm -rf "$R"
    mkdir -p "$D/releases"
    ln -s /opt/codex-release "$R"
  fi
  # After an image update the old version's link would still be "current": drop links to the
  # image copy that carry another version's name, and point "current" at this version unless the
  # app has installed a release of its own there.
  for old in "$D"/releases/*; do
    if [ "$old" != "$R" ] && [ -L "$old" ] && [ "$(readlink "$old")" = /opt/codex-release ]; then rm -f "$old"; fi
  done
  if [ ! -e "$D/current" ] || [ "$(readlink -f "$D/current")" = "$(readlink -f /opt/codex-release)" ]; then
    ln -sfn "$R" "$D/current"
  fi
  chown "$UID_:$UID_" "$H/.codex" "$H/.codex/packages" "$D" "$D/releases"
  chown -h "$UID_:$UID_" "$R" "$D/current"

  # The app leaves its app-server daemon (~150MB+) running after the student disconnects;
  # stop it after 30 minutes without any SSH session. The app starts it again on reconnect.
  (
    idle=0
    while sleep 300; do
      if pgrep -f "^sshd: $U" >/dev/null; then idle=0; else idle=$((idle + 1)); fi
      if [ "$idle" -ge 6 ]; then pkill -u "$U" -f 'codex.* app-server' || true; fi
    done
  ) &
fi

exec /usr/sbin/sshd -D -e
