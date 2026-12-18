# RWS architecture and key technologies

What RWS is made of and how each part works. Installation: [install.en.md](install.en.md); security: [security.en.md](security.en.md);
overview: [README](../README.en.md). 한국어: [architecture.ko.md](architecture.ko.md)

## 1. Overview

```
 Student PC ──SSH (external port)──▶ [gateway/router] ──▶ host :50000+NN ──DNAT──▶ rws-userNN :22 (sshd)
 Browser ────HTTP(S)───────────────▶ [TLS gateway] ───▶ nginx :80
                                                         ├─ /user01/…  ─▶ 172.30.0.(10+NN):<port>  (student app)
                                                         └─ anything else ─▶ 127.0.0.1:8100        (control plane)

 Control plane (FastAPI, systemd rws.service, root)
   ├─ Docker API ── create/start workspaces, change limits
   ├─ nginx config generation (/etc/nginx/rws/proxies.conf) + reload
   ├─ XFS project quotas (xfs_quota) ── home size
   ├─ iptables ── workspace isolation, SSH blacklist
   ├─ fail2ban ── jail on/off, whitelist
   └─ SQLite (WAL) ── accounts, sessions, URLs, settings, events, metrics
```

| Layer | Technology | Location |
|---|---|---|
| Control plane | Python 3 · FastAPI · uvicorn, one process plus background threads | `app/` |
| Storage | SQLite (WAL mode), one file | `/srv/rws-data/app/rws.db` |
| UI | Plain HTML/CSS/JS, no build step (only Chart.js vendored) | `static/` |
| Student servers | One Docker container per account (Ubuntu 22.04 + sshd) | `workspace/` |
| Web entry point | nginx (portal + path-based reverse proxy) | `deploy/*.in` |
| Data volume | XFS loop image (`prjquota`) holding Docker data, homes and the database | `/srv/rws-data` |
| Security | iptables, fail2ban, PBKDF2 passwords, CSRF tokens | `app/docker_mgr.py`, `app/fail2ban.py`, `app/auth.py` |

Python dependencies: `fastapi`, `uvicorn`, `docker` (Docker SDK), `psutil`, `segno` (QR codes).

## 2. Control plane (`app/`)

| Module | Role |
|---|---|
| `main.py` | Pages and JSON API; startup (database, accounts, firewall, fail2ban sync, re-applying memory limits, collector) |
| `config.py` | All installation values (`RWS_*` / `.env`), memory capacity, time zone |
| `db.py` | SQLite connection, schema, `settings`, key-value store (`kv`), event log |
| `auth.py` | Password hashing, account seeding, cookie sessions |
| `docker_mgr.py` | Container lifecycle, resource limits, quotas, firewall, sshd hardening, autostart |
| `proxy.py` | Deployment URLs → nginx `location` blocks, tested before reload |
| `images.py` | Workspace image registry (local tag, registry pull, upload) and contract check |
| `agentdoc.py` | Environment brief for AI tools (`AGENTS.md`/`CLAUDE.md`) |
| `collector.py` | Metrics every 30 s, SSH and proxy log aggregation, hourly rollups |
| `analytics.py` | KPI comparison per release, practice period or custom range |
| `fail2ban.py` | Jail on/off, whitelist, blacklist (iptables `RWS-BLOCK`) |
| `portcheck.py` | Verifies gateway external port → internal SSH port forwarding |
| `setup.py` | Health checks and fixes behind Admin console › Initial setup |
| `brand.py` | Site name and logo |

### Two layers of configuration
- **`.env` (decided at install time)**: domain, ports, paths, number of accounts, network range, time zone. Read by `config.py`; `scripts/render-deploy.sh` fills the nginx/systemd templates (`deploy/*.in`) from the same values.
- **Database `settings` (changed while running)**: site URL, SSH host, default password, host memory / reserve / swap allowance, default image, external port mapping. Edited in Admin console › Settings and applied without a restart.

## 3. Student workspaces (Docker)

One container is one student's Linux server (`docker_mgr._create`).

| Item | Implementation |
|---|---|
| Name and address | `rws-userNN`, fixed IP `172.30.0.(10+NN)` on the dedicated bridge `rws-net` (`rws-br0`) |
| SSH | Container port 22 published on host port `ssh_port_start + NN` (default 50000+); the gateway forwards an external port there |
| Home | Bind mount of `/srv/rws-data/homes/userNN` → files survive container re-creation |
| Host keys | `/srv/rws-data/hostkeys/userNN` → the SSH fingerprint stays the same across re-creation |
| Home size | XFS project quota (one project ID per account), default 1.5 GB |
| System area | `storage_opt size` (overlay2 on XFS with pquota), default 512 MB |
| CPU and processes | `NanoCpus` (default 1 vCPU), `pids_limit 1024` |
| Capabilities | Docker's default set minus `NET_RAW` (`config.WORKSPACE_CAP_DROP`). The images remove ping's file capability so it uses unprivileged ICMP sockets |
| Restarts | `restart_policy unless-stopped`, `init: true` (reaps zombies) |
| Logs | json-file, 5 MB × 2 |
| Account creation | The image entrypoint creates the user from `RWS_USER`/`RWS_UID` and runs `sshd -D` |

### Images
- `workspace/Dockerfile` is multi-stage: `base` (Ubuntu 22.04, Node 22, Python 3.10, sshd, tmux) → `basic` and `codex` (with Codex CLI).
- The `codex` wrapper (`/usr/local/bin/codex`) starts the TUI with `--no-daemon`; the background daemon doubled memory use and was OOM-killed in small containers.
- `scripts/update-codex.sh` + `rws-codex-update.timer`: daily at 04:30 (`RWS_TZ`) it checks npm, builds and smoke-tests a new image and swaps it in (previous one kept as `:codex-prev`).
- Images added by admins are checked in a throwaway container without network before registration (account creation, `chpasswd`, `sudo`, `tmux`, sshd config location).

### Autostart
`watch_starts` follows Docker `start` events; when a workspace starts it runs the student's `~/.rws/autostart` commands in tmux session `autostart` as the student, so apps come back after a reboot.

### Environment brief for AI tools
`agentdoc.py` writes a per-account brief (public URL ↔ port, bind to `0.0.0.0`, base path, memory limit, work folder `~/myapp`) into the `RWS:BEGIN`…`RWS:END` block of `~/AGENTS.md`, `~/CLAUDE.md` and `~/.codex/AGENTS.md`, leaving the rest of each file alone. The tools start in `~`, read the brief immediately and create projects in `~/myapp`.

## 4. Memory management

RWS uses two Docker memory settings on cgroup v2.

| Docker | cgroup file | RWS value |
|---|---|---|
| `Memory` | `memory.max` | the account's memory limit (RAM) |
| `MemorySwap − Memory` | `memory.swap.max` | swap allowance `mem_burst_mb` (default 512 MB) |

Sequence: normal up to the RAM limit → past it only that container is swapped out and **slows down but keeps running** → when the swap allowance is full too, the process is OOM-killed.
Short spikes (`npm install`, a build) survive; a program that keeps leaking is eventually stopped.

- **`memory.high` is not used.** Once a container is over `memory.high` with no swap left, the kernel throttles it indefinitely without it ever reaching `memory.max`: it neither dies nor recovers (observed as a hang of more than 5 minutes in testing).
- **Host swap**: `install.sh` creates a 2 GB swap file (`/swap.rws`, `RWS_SWAP_MB`) and sets `vm.swappiness=10`, so the host rarely swaps except for containers over their limit.
- **Capacity** (`config.py`): `capacity = host memory − host reserve (default 1.5 GB)`, fair share = `capacity ÷ active accounts` (64 MB steps). Host memory comes from the kernel (`MemTotal`) unless set in Admin console › Settings › Host memory.
- Limits and the allowance change **without a restart** (same API as `docker update`) and are re-applied to every container when the control plane starts (`apply_mem_all`).
- **VM memory balloons**: when a hypervisor's virtio-balloon reclaims memory, `MemTotal` itself shrinks. That does not suit a server that hands out memory in advance; the kernel option `initcall_blacklist=virtio_balloon_driver_init` turns the driver off ([install.en.md](install.en.md)).

## 5. Web routing (nginx)

- The portal and student apps share **one host name**, split by path: `/user01/` by default and up to three more `/user01-<name>/`. This works even when the gateway in front forwards only one exact host name.
- `proxy.py` generates `location ^~ /user01/ { proxy_pass http://172.30.0.11:3000/; … }` for approved accounts → runs `nginx -t` → restores the previous file on failure, reloads on success.
- Two path modes
  - **Strip prefix** (default): `/user01/x` → `/x` in the app; absolute redirects from the app get the prefix back (`proxy_redirect`).
  - **Keep prefix**: `/user01/x` → `/user01/x` in the app, for dev servers that know their base path (Vite, Next).
- When an app does not answer, nginx shows the control plane's notice page (`/_rws/unavailable`).
- Access is logged separately (`rws_proxy.log`) and aggregated per URL per hour by the collector.

## 6. Authentication and security

| Area | Implementation |
|---|---|
| Portal passwords | PBKDF2-SHA256, 240,000 rounds, per-account salt, 8–64 characters. Students must replace the default password at first login. 10 failures lock an account for 5 minutes |
| Sessions | Random token cookie (only its SHA-256 hash is stored), 12 hours. Over https: `__Host-` prefix + Secure |
| CSRF | Student apps share the origin, so every API call needs `X-CSRF-Token`, which only appears in top-level page loads |
| Framing | Portal pages send `X-Frame-Options: DENY`, `frame-ancestors 'none'` |
| Cookie separation | nginx strips the portal session cookie from requests to student apps, and `Service-Worker-Allowed` / `Clear-Site-Data` from their responses |
| SSH passwords | Generated per account (`xxxx-xxxx-xxxx`), separate from the portal password. Students can switch to SSH keys |
| sshd hardening | On every container start: `AllowUsers <account>`, `MaxAuthTries 3`, `LoginGraceTime 20`, `MaxStartups 10:30:30` at the top of the config |
| Isolation | `enable_icc=false`, `NET_RAW` dropped (no ARP/IP spoofing on the bridge). iptables drops new connections from workspaces to the host (except DNS) and to private ranges (10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16) |
| SSH blocking | fail2ban jails `sshd`, `rws-ssh`, `rws-ssh-invalid`, `rws-ssh-slow`, **all off after install** (behind a gateway or NAT every student shares one IP; whitelist first) |
| Blacklist | iptables chain `RWS-BLOCK` (port 22 in INPUT and DOCKER-USER), rebuilt from the database after a reboot |

The data directory `/srv/rws-data/app` (database, logs) is mode 700. Threat model, checklist and known limitations: [docs/security.en.md](security.en.md).

Failed student SSH logins are read from each container's sshd output by the collector and written one per line to `/var/log/rws/ssh-auth.log`, which fail2ban watches. Because of Docker's DNAT, bans are applied in the `DOCKER-USER` chain.

## 7. Metrics and statistics

- Every 30 s `collector.py` records host and per-container CPU, memory (read straight from cgroup files), network, home usage and SSH sessions.
- Raw samples are kept for 14 days; hourly rollups are kept forever.
- Events (logins, SSH sessions, admin actions…) go to the `events` table and can be exported as CSV or JSON.
- Daily statistics and the comparison page cut days at midnight in `RWS_TZ`.

## 8. Public pages

- `/releases`: the public list of deployments, no login. Only URLs whose app is answering are shown; page `<title>`s are cached 60 s. Likes: one per browser cookie, rate-limited per IP.
- `/api/public/qr.svg?u=<url>`: QR code (SVG, segno, error correction M, cached) for addresses on this site only; anything else gets 400, so it cannot be used as a general QR generator. The admin console and the release site share one full-screen viewer (`static/js/qr.js`).

## 9. Student getting-started guide

The guide follows the image's AI tool; commands are pre-filled with the account's details.

- **Codex image**, two paths:
  - *Terminal only* — SSH with the password → `codex login --device-auth` → `codex`. No key setup; the fastest way in.
  - *Codex app* — create an SSH key on the PC → register the public key on the server → add it to `~/.ssh/config` → connect from the Codex desktop app (separate commands for Windows and macOS/Linux).
  - A fold-out help under the login step: ChatGPT › Settings › Security, at the very bottom, "Enable device code login for Codex, Excel, PowerPoint and Word" must be on for device code login.
- **Basic image**: SSH in → install Claude Code (into home, no sudo) → `claude`.
- Both: an optional tab for registering a server-side SSH key with GitHub.

## 10. UI language (i18n)

- The Korean source text is the translation key. Translations live in one file per language, `static/i18n/<lang>.json`, shared by the browser and the server. Keys without a translation fall back to Korean.
- The language is one global setting (DB settings `lang`, initial value `RWS_LANG`, default `ko`). Changing it in Admin console › Settings › Language applies to every user and rewrites the students' AI environment brief.
- Browser: `tx('source', args…)` in `static/js/i18n.js` fills `{0}` placeholders. The server puts `<html lang>` and `/i18n/<lang>.js` (the dictionary, versioned by file mtime) into each page. Dates and numbers use the language's locale; times are shown in `RWS_TZ`.
- Static HTML: `{{t:source}}` markers are replaced when the server renders the page.
- Server: `tr()` in `app/i18n.py` translates error messages, setup checks and the like; module-level tables (KPIs, fail2ban rules, built-in image names) go through `tr_tree()` when sent. The students' AI environment brief has a template per language (`agentdoc.py`).
- Maintenance: `scripts/i18n-check.py` collects keys from the code and lists missing and unused translations (`--json` prints a list to fill in).
- Not covered: the login banner (motd) inside containers and image build logs stay in Korean.
