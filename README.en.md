# RWS — Release Web Service

A practice-server platform for "vibe coding" classes. Every student account (by default `user00`–`user18`) gets its own
Linux server as a Docker container, and a web portal (`https://<RWS_DOMAIN>`) handles approval, management and monitoring.
Students build apps with AI coding tools (Codex CLI, Claude Code) on their server and publish them at a path on the same site.

> The portal and admin console UI are in Korean. This document gives English names with the Korean labels in parentheses
> so you can find them on screen. 한국어: [README.ko.md](README.ko.md). Set the UI to English in Admin console › Settings › Language.

- The default site name is **RWS**. Change it with `RWS_BRAND` in `.env` or in Admin console › Settings › Site name · Logo (설정 › 사이트 이름 · 로고), where a logo can be uploaded too.
- Internal names all use the `rws` prefix: environment variables (`RWS_*`), the service (`rws.service`), images (`rws-workspace:*`), the data path (`/srv/rws-data`).
- Everything that differs between installations (domain, SSH host, number of accounts, time zone, network, memory) lives in `.env` or the console settings; the code contains no school- or server-specific addresses.
- Architecture and key technologies: **[docs/architecture.en.md](docs/architecture.en.md)**
- Security design, operator checklist and known limitations: **[docs/security.en.md](docs/security.en.md)**
- Installation and operation: **[docs/install.en.md](docs/install.en.md)**

## Recent changes

| Area | Change |
|---|---|
| Memory | Each account gets a **RAM limit plus a swap allowance** (`mem_burst_mb`, default 512 MB). Past the limit a workspace slows down; only when the allowance is also used up is the process killed. `memory.high` was removed (it could leave a workspace hung forever). The installer creates a 2 GB host swap file (`swappiness 10`) |
| Memory | Host memory, host reserve and swap allowance are set in **Admin console › Settings › Host memory (호스트 메모리)**, for VMs whose memory balloon makes the kernel report less RAM |
| SSH blocking | All fail2ban jails are **off after a fresh install** and the whitelist starts empty. Add shared IPs first, then turn jails on in the console |
| Student guide | The Codex guide offers two paths: **terminal only** (password SSH → `codex login --device-auth`) or **Codex app** (SSH key). A fold-out help explains ChatGPT's device code login switch |
| AI tools | Codex and Claude start from the home folder; `AGENTS.md`/`CLAUDE.md` tell them to create projects in `~/myapp` |
| QR codes | Large QR codes for every deployment and for the release list, in the admin console and on the release site (`/api/public/qr.svg`, this site's addresses only) |
| Portability | One time zone setting, `RWS_TZ` (daily statistics, comparison page, Codex update time). Site-specific addresses removed from the repository |
| UI language | Korean and English. Switch for everyone in Admin console › Settings › Language (default Korean, `RWS_LANG`). Covers the portal, console, server messages and the students' AI environment brief ([architecture](docs/architecture.en.md#10-ui-language-i18n)) |
| Docs | README and docs split into `.ko.md` / `.en.md`; `README.md` is a bilingual landing page |
| Security | Workspaces run without `NET_RAW` (no spoofing on the shared bridge); 172.16/12 and 100.64/10 added to the blocked private ranges; data directory mode 700; portal passwords 8+ characters; `Clear-Site-Data` stripped from student responses. New [docs/security.en.md](docs/security.en.md) |

## Components

| Component | Location |
|---|---|
| Control plane (FastAPI) | `app/` — systemd `rws.service`, 127.0.0.1:`RWS_PORT` (default 8100) |
| Portal UI | `static/` (login / dashboard / admin; comparison analytics in `js/compare.js`) |
| Workspace images | `workspace/` → `rws-workspace:codex` (with Codex CLI) / `rws-workspace:basic` (plain, for Claude Code). Ubuntu 22.04, Node 22, Python 3.10, sshd. Per account: Instances › Resources or "Change image"; default for new accounts: Settings › Default image, or "Set as default" in the image list |
| Codex auto-update | `scripts/update-codex.sh` — `rws-codex-update.timer` checks npm for a newer Codex CLI daily at 04:30 (`RWS_TZ`, default Asia/Seoul), rebuilds and smoke-tests `rws-workspace:codex`, then swaps it in (previous image kept as `:codex-prev`). Log: `/srv/rws-data/app/codex-update.log` |
| Codex launcher | The image's `/usr/local/bin/codex` wrapper runs the TUI with `--no-daemon` (the separate daemon process doubles memory use and was OOM-killed in small workspaces). Opt out with `RWS_CODEX_DAEMON=1 codex` |
| nginx | `/etc/nginx/sites-available/rws`, generated `/etc/nginx/rws/proxies.conf` (templates in `deploy/*.in`) |
| Configuration | `.env` (see `.env.example`) — domain, ports, paths, number of accounts, network, time zone |
| Data volume | `/srv/rws-data` (XFS loop image, `prjquota`) — Docker data, homes and the database |
| Database / log | `/srv/rws-data/app/rws.db`, `/srv/rws-data/app/rws.log` |

## Installation

```bash
git clone <this repo> ~/rws && cd ~/rws
sudo scripts/install.sh --domain lab.example.com   # packages, XFS volume, Docker, nginx, images, services (--dry-run to preview)
```

Then open `http://<server>/admin/setup` (Admin console › **Initial setup (초기 설정)**) and enter the site URL, SSH host,
student default password, site name and logo, and external SSH ports. The page checks the server (volume, Docker, images,
nginx, firewall, HTTPS, ports) and fixes what it can with a button. Work outside the server (DNS, HTTPS, firewall, port
forwarding), manual installation, troubleshooting and backups are covered in **[docs/install.en.md](docs/install.en.md)**.

## Adding workspace images

Admin console › Workspace images › Add image (`app/images.py`). Registered images can be chosen per account and as the default.

| Source | Input | Notes |
|---|---|---|
| Local image | A Docker image on this server (`my-ws:latest`) | Rebuilding under the same name affects containers created afterwards |
| Registry | `ghcr.io/org/ws:1.0` etc. | Pulled by the server; run `sudo docker login` first for private registries. Stored as `rws-custom:<key>` |
| File upload | `docker save image:tag \| gzip > ws.tar.gz` | Up to `RWS_IMAGE_UPLOAD_MAX_MB` (default 8192 MB), one image. Check the upload limit of any gateway in front of nginx |

- Image requirements and an example Dockerfile: [docs/workspace-image.en.md](docs/workspace-image.en.md)
- Before registration a test container (no network, same capability restrictions as real workspaces) checks the contract: the entrypoint creates the `RWS_USER`/`RWS_UID` account, keeps host keys in `/etc/ssh/rws_keys` and runs `sshd -D`; `bash`, `sudo`, `chpasswd`, `tmux` and `/etc/ssh/sshd_config` exist. The easiest start is `FROM rws-workspace:basic`.
- Each image declares its AI tool (Codex / Claude Code), which selects the student guide and the `AGENTS.md`/`CLAUDE.md` content.
- Images in use, the default image and the built-in images (codex, basic) cannot be deleted.

## Per-account resources (defaults, changeable in the console)

- Home directory 1.5 GB (XFS project quota), system area 512 MB (container rootfs limit)
- Memory: (host memory − 1.5 GB reserve) ÷ active accounts (768 MB with 16 GB and 19 accounts), 1 vCPU, 1024 processes
  - Past the limit a workspace uses up to its swap allowance (default 512 MB) and slows down; when that is full too the process is killed. Host memory, reserve and allowance: Settings › Host memory
  - Disable account (계정 비활성화): blocks login, stops the container, disables its URLs. Files and settings stay; the account no longer counts toward the memory budget. Enabling it returns it to "not approved"
  - Distribute memory (메모리 분배) in the instance list: applies one limit to the selected (or all active) accounts without restarting them
- SSH ports: internal 50000–50018 (each container binds one on this server) ← external gateway ports (shown to students)
  - External port mapping: Settings › External SSH ports (`user01 38821` per line), or per account in Instances › Resources
- Deployment URLs: default `/user01/` → port 3000, up to 3 more as `/user01-<name>/`
  - Path handling: strip prefix (default; static sites and ordinary servers) / keep prefix (Vite and Next dev servers with a base path)
  - Public release list without login: `https://<RWS_DOMAIN>/releases` (API `/api/public/releases`, page titles cached 60 s). Likes: one per site per browser cookie, 300 per visitor IP per 10 minutes
  - Each URL can carry a 100-character description, shown in every list
- Autostart: commands in the student's `~/.rws/autostart` (one per line) run in tmux session `autostart` as the student whenever the container starts (host reboot, restart, console start)
- AI environment brief: generated by `app/agentdoc.py`, shown as a copyable prompt and kept in `~/CLAUDE.md`, `~/AGENTS.md` and `~/.codex/AGENTS.md` (only the `RWS:BEGIN`…`RWS:END` block)

## Security (summary)

See [docs/security.en.md](docs/security.en.md) for the full picture.

- Workspaces cannot talk to each other (`enable_icc=false`), have no raw sockets (`NET_RAW` dropped), and cannot open new connections to the host or private networks (iptables, applied at startup)
- Each container's sshd gets `AllowUsers <account>`, `MaxAuthTries 3`, `LoginGraceTime 20`, `MaxStartups 10:30:30` on every start
- Two passwords: portal login (initially `RWS_DEFAULT_PASSWORD`, changed by the student on first login) and SSH (generated per account as `xxxx-xxxx-xxxx`, shown in the portal)
- Student apps share the portal's origin, so the portal session cookie is stripped before requests reach them, every API call needs a CSRF token delivered only in top-level page loads, and console pages cannot be framed or fetched
- fail2ban jails `sshd`, `rws-ssh`, `rws-ssh-invalid`, `rws-ssh-slow` and an iptables blacklist (`RWS-BLOCK`), controlled from Admin console › Access blocking (접속 차단). **All jails start off**: behind a gateway, NAT or school Wi-Fi every student shares one IP. Whitelist those addresses first, then enable the jails

## Operations

```bash
sudo systemctl restart rws          # restart the control plane
sudo tail -f /srv/rws-data/app/rws.log
sudo docker ps --filter label=rws=1 # workspace containers
sudo ~/rws/scripts/update-codex.sh            # rebuild the Codex image if npm has a newer CLI (--force, --apply)
sudo docker tag rws-workspace:codex-prev rws-workspace:codex   # roll the Codex image back
cd ~/rws/workspace && sudo docker build --target codex -t rws-workspace:codex . && sudo docker build --target basic -t rws-workspace:basic .
```
New images and security settings for containers (capabilities etc.) apply when an account's container is recreated
(console "Reset" (초기화), "Change image", or saving its resources).

## Upgrading from GWS (v1.0)

v1.0 used `gws` as its internal name. This only matters for servers installed back then.
`GWS_*` variables, `GWS_USER`/`/etc/ssh/gws_keys` in images and `~/.gws/autostart` in homes are still recognised;
migrate the server with `scripts/migrate-gws-to-rws.sh` ([docs/install.en.md](docs/install.en.md#10-migrating-from-gws-to-rws)).

## License

MIT — see [LICENSE](LICENSE).
