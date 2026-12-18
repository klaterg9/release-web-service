# Two workspace images share one base:
#   docker build --target basic -t rws-workspace:basic .   (기본 · Claude Code 실습용)
#   docker build --target codex -t rws-workspace:codex .   (Codex CLI 포함)
#   --build-arg APT_MIRROR=http://mirror.kakao.com  use a nearby apt mirror (default: official); TZ sets the time zone;
#   --build-arg BRAND=<name>  site name in the login banner (default RWS).
FROM ubuntu:22.04 AS base
ARG APT_MIRROR=
ARG TZ=Asia/Seoul
ENV DEBIAN_FRONTEND=noninteractive TZ=${TZ} LANG=C.UTF-8 LC_ALL=C.UTF-8
RUN if [ -n "$APT_MIRROR" ]; then sed -i "s#http://archive.ubuntu.com#$APT_MIRROR#; s#http://security.ubuntu.com#$APT_MIRROR#" /etc/apt/sources.list; fi \
 && apt-get update && apt-get install -y --no-install-recommends \
      openssh-server sudo ca-certificates curl wget git vim nano less tmux htop \
      unzip zip jq tree tzdata iputils-ping net-tools dnsutils lsof procps \
      build-essential python3 python3-pip python3-venv python-is-python3 gnupg bubblewrap \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && apt-get clean && rm -rf /var/lib/apt/lists/* /root/.npm \
 && ln -sf /usr/share/zoneinfo/${TZ} /etc/localtime \
 && rm -f /etc/ssh/ssh_host_* /etc/update-motd.d/* /etc/legal \
 && mkdir -p /run/sshd /etc/ssh/rws_keys \
 && (setcap -r /usr/bin/ping 2>/dev/null || true)
# ^ ping uses unprivileged ICMP sockets, so it keeps working in workspaces started without NET_RAW.
COPY sshd_config /etc/ssh/sshd_config
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
COPY skel/ /etc/skel/
COPY motd /etc/motd
# Site name in the login banner (scripts/update-codex.sh passes RWS_BRAND from .env).
ARG BRAND=RWS
RUN sed -i "s/@BRAND@/${BRAND}/g" /etc/motd
RUN chmod 755 /usr/local/bin/entrypoint.sh
EXPOSE 22
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]

FROM base AS basic
RUN echo '  - Claude Code 설치: curl -fsSL https://claude.ai/install.sh | bash   → 실행: claude' >> /etc/motd

FROM base AS codex
# Pin the CLI version at build time (scripts/update-codex.sh passes the current npm `latest`);
# a new value also invalidates the layer cache so the image really picks up the new release.
ARG CODEX_VERSION=latest
# Codex CLI lives in the image so it costs no home quota or install-time RAM (~460MB unpacked).
# /opt/codex-release has the same layout as the release the Codex app would otherwise download
# into ~/.codex/packages; entrypoint.sh points the app at it.
RUN npm install -g @openai/codex@${CODEX_VERSION} --no-audit --no-fund && rm -rf /root/.npm \
 && V=$(dirname "$(find /usr/lib/node_modules/@openai/codex -name codex-package.json -path '*vendor*' | head -1)") \
 && ln -s bin/codex "$V/codex" && ln -s "$V" /opt/codex-release \
 && echo '  - Codex 는 이미 설치되어 있습니다. 처음 한 번: codex login --device-auth' >> /etc/motd
# bwrap cannot create user namespaces inside the container, so Codex's own sandbox blocks every
# file write; the container is already the isolation boundary. Users can still override in ~/.codex.
COPY codex-config.toml /etc/codex/config.toml
# `codex` → `codex --no-daemon` for the TUI: the separate daemon process doubles Codex's memory
# and gets OOM-killed in a small workspace (see codex-wrapper.sh). /usr/local/bin wins over /usr/bin.
COPY codex-wrapper.sh /usr/local/bin/codex
