# Installation and operation guide

How to install RWS on a new server. 한국어: [install.ko.md](install.ko.md)

The admin console UI is in Korean; screen names are given in English with the Korean label in parentheses.

| Stage | Where | What |
|---|---|---|
| A. Prepare the server | Server terminal (run `scripts/install.sh` once) | Packages, XFS data volume, Docker data location, swap, Python, `.env`, nginx/systemd, image build, services |
| B. Outside the server | DNS, router, cloud console | Domain, HTTPS, opening and forwarding ports |
| C. The rest | Browser: Admin console › **Initial setup (초기 설정)** (`/admin/setup`) | Site URL, SSH host, student default password, site name and logo, external SSH ports, health checks with fix buttons |

The **Initial setup** page shows the state of each item and fixes what the server can do itself with a button.
For everything else it points to the chapter number of this document.

---

## 0. Requirements

| Item | Minimum | Recommended (19 students) |
|---|---|---|
| OS | Ubuntu 22.04 / 24.04, Debian 12 (apt based) | Ubuntu 22.04 LTS |
| CPU | 2 vCPU | 4+ vCPU (1 vCPU per account, rarely all busy at once) |
| Memory | 4 GB | 16 GB (about 768 MB per account, 1.5 GB kept for the host) |
| Disk | 30 GB free | 60 GB+ (40 GB data volume + OS and image sources) |
| Network | An address students can reach (public IP or school/company network) | Domain + HTTPS |
| Privileges | root (sudo) | |

- Built for amd64. arm64 servers work, but the workspace images must be built on that server.
- The default memory per account is `(host RAM − 1.5 GB) ÷ number of accounts`; the number of accounts is `RWS_USER_COUNT` in `.env`.

### Memory limit and burst allowance
- An account's memory limit is the container's RAM ceiling (`memory.max`). Going past it does not kill the process right away; the container's memory is pushed out to disk swap and it slows down.
- Each account may use swap up to its **burst allowance** (default 512 MB, `memory.swap.max`); when that is full too, the process is killed. A 768 MB account therefore has 768 MB RAM + 512 MB swap.
- `memory.high` (soft limit) is not used: over `high` with swap full, the kernel keeps stalling the process, which then neither dies nor recovers.
- Change the allowance in Admin console › Settings › Host memory (호스트 메모리); saving applies it to every instance immediately. 0 means killed at the limit (the old behaviour).
- Without host swap the allowance has no effect and processes are killed at the limit. `install.sh` creates a swap file.
- On a cloud or virtualised VM, if `free -m` shows less total memory than you were given, the hypervisor's memory balloon may be holding it. Enter the real size in Settings › Host memory, or turn the balloon off on the host (kernel option `initcall_blacklist=virtio_balloon_driver_init`).

---

## 1. Preparing the server

```bash
sudo apt-get update && sudo apt-get install -y git
git clone <this repository> ~/rws && cd ~/rws
sudo scripts/install.sh --domain lab.example.com          # try --dry-run first if you like
```

What `install.sh` does (safe to run again; finished steps are skipped):

1. **Packages**: `docker.io nginx python3-venv xfsprogs curl` (an existing `docker-ce` from Docker's repository is kept)
2. **Data volume**: creates `/var/lib/rws-xfs.img` (default 40 GB, `--data-size`) as XFS, mounts it on `/srv/rws-data` with `prjquota` and adds it to `/etc/fstab` → [chapter 2](#2-data-volume-xfs)
3. **Docker data location** moved to `/srv/rws-data/docker` (`/etc/docker/daemon.json`) → [chapter 3](#3-docker-data-location)
4. **Swap file** `/swap.rws` (default 2 GB, `RWS_SWAP_MB` in `.env`, 0 skips it) added to `/etc/fstab`, `vm.swappiness=10`. Existing swap is left alone
5. **Python virtualenv** `.venv` + `requirements.txt`
6. **`.env`**: if missing, copied from `.env.example` with the domain and a random student default password filled in (mode 600)
7. **nginx site + systemd units** (`scripts/render-deploy.sh --install`). The default nginx site (`sites-enabled/default`) is disabled because it also claims port 80
8. **Workspace images** `rws-workspace:basic` and `rws-workspace:codex` (about 10 minutes; `--skip-images` to build later from the console)
9. **Services** `rws` and `rws-codex-update.timer` are started, checked, and the **initial admin password** is printed

Then open `http://<server>/admin/setup` and log in as `admin` with the printed password. You change it at first login.

> Lost the initial admin password: `sudo grep "initial password" /srv/rws-data/app/rws.log`.
> If you already changed it, the database has to be edited ([chapter 8](#8-troubleshooting)).

### Manual installation
Without `install.sh`, set up the volume and Docker as in chapters 2–3, then:

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env && chmod 600 .env && vi .env
sudo scripts/render-deploy.sh --install
cd workspace && sudo docker build --target basic -t rws-workspace:basic . && sudo docker build --target codex -t rws-workspace:codex . && cd ..
sudo systemctl enable --now rws rws-codex-update.timer
```

---

## 2. Data volume (XFS)

Home directory limits (1.5 GB per account etc.) use **XFS project quotas**, and the container system-area limit (`storage_opt size`) only works with **overlay2 on XFS with pquota**.
So the database, the student homes and Docker's data must all live on XFS mounted with `prjquota`.

`install.sh` uses a loop image file. An empty disk (e.g. an extra cloud volume `/dev/vdb`) is faster:

```bash
sudo mkfs.xfs /dev/vdb                       # erases the disk
sudo mkdir -p /srv/rws-data
echo '/dev/vdb /srv/rws-data xfs prjquota,nofail 0 0' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount /srv/rws-data
findmnt /srv/rws-data                        # OPTIONS must include prjquota
```

- To use another location, change `RWS_DATA_MOUNT` in `.env` and move `data-root` (chapter 3) below it.
- Growing the loop image: stop the service and Docker, then `sudo truncate -s +20G /var/lib/rws-xfs.img && sudo losetup -c $(losetup -j /var/lib/rws-xfs.img | cut -d: -f1) && sudo xfs_growfs /srv/rws-data`.
- If the **root filesystem is already XFS mounted with `prjquota`** (kernel option `rootflags=prjquota`), no separate volume is needed.

## 3. Docker data location

`/etc/docker/daemon.json`:

```json
{"data-root": "/srv/rws-data/docker", "storage-driver": "overlay2", "mtu": 1400,
 "log-driver": "json-file", "log-opts": {"max-size": "10m", "max-file": "3"}}
```

Run `sudo systemctl restart docker`, then check with `docker info | grep -E 'Root Dir|Storage Driver'`.

- Existing Docker data is not moved. If the server already ran other containers, copy it first: `rsync -aHAX /var/lib/docker/ /srv/rws-data/docker/`.
- `mtu` must be below the server's network MTU. If workspaces' internet connections stall on a cloud (MTU 1450 etc.), this is why. The workspace network MTU is `RWS_NETWORK_MTU` in `.env` (default 1400).

---

## 4. Domain and HTTPS

### Domain
Point an `A` record at the server's public IP (e.g. `lab.example.com → 203.0.113.10`).
Without a domain, an IP address works too: enter `http://203.0.113.10` as the site URL and the IP as the SSH host in Initial setup.

### HTTPS: pick one
The portal exchanges passwords, so HTTPS is required if it is reachable from outside the school or company network.

**(1) Certificate on this server's nginx — certbot (most common)**
```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d lab.example.com      # port 80 must be reachable from the internet
```
certbot adds a 443 block to `/etc/nginx/sites-available/rws`.
Running `render-deploy.sh --install` again (the "Apply config" button in Initial setup) overwrites that file; re-attach the certificate afterwards with `sudo certbot --nginx -d lab.example.com --reinstall`.

**(2) TLS gateway / reverse proxy in front** (school gateway, Cloudflare, cloud load balancer)
- The gateway terminates HTTPS and forwards to **port 80** on this server.
- The gateway must send `X-Forwarded-Proto: https`. If it does not, put `RWS_FORWARDED_PROTO=https` in `.env` and apply the config.
- **Upload size**: image uploads in the console (up to 8 GB) can hit the gateway's limit (100 MB on Cloudflare's free plan). Use the registry method for large images.
- **WebSockets** must be allowed for live features in student apps (HMR, sockets).
- If the site is HTTPS-only, set `RWS_COOKIE_SECURE=1` and consider HSTS on the gateway.

**(3) No HTTPS** (classroom network only)
With the default `RWS_COOKIE_SECURE=auto` logins work over http. Initial setup marking "HTTPS needs checking" is expected.

| `.env` | Meaning |
|---|---|
| `RWS_COOKIE_SECURE=auto` (default) | Secure cookie for https visits, plain cookie for http |
| `RWS_COOKIE_SECURE=1` | Always Secure (https-only sites; recommended) |
| `RWS_FORWARDED_PROTO=auto` (default) | Use the gateway's `X-Forwarded-Proto`, else the real scheme |

---

## 5. Port forwarding and firewall

### Ports to open
| Port | Purpose | From |
|---|---|---|
| 80 | Portal + student sites (http, certbot validation) | internet → server |
| 443 | HTTPS (option (1) in chapter 4) | internet → server |
| 50000 … 50000 + accounts − 1 | Student SSH (default 50000–50018, user00 = 50000) | students → server (or gateway → server) |
| 22 | Server administration SSH | administrators only |

Change the start port with "Assign internal ports" on the SSH ports page; the default for new accounts is `RWS_SSH_PORT_START` in `.env`.

**Server firewall (with ufw)**
```bash
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 50000:50018/tcp && sudo ufw allow OpenSSH
```
> Ports published by Docker (student SSH) are handled before ufw rules, so they are open even with ufw enabled. Block them at the cloud security group or router if needed.

**Cloud security group** (AWS, GCP, Oracle, NCP…): allow the ports above inbound. Restrict port 22 to administrator IPs.

### Behind a router or gateway (external port ≠ internal port)
Forward the **external port** students use to this server's **internal port**:

```
student → gateway:38821  →  server:50001 (user01's container)
```

1. On the gateway/router, create one rule per account: external port → `server-IP:5000N`. Any external port number works.
2. Admin console › **SSH ports (SSH 포트)** › "Paste" (붙여넣기로 입력): one `user01 38821` line per account. The student portal shows these external ports.
3. "Check all" (전체 점검): the server connects to the external addresses itself and reports per account: OK / no response / reaches another account.

### Direct access without a gateway
External port = internal port. Press **"Same as internal ports"** (내부 포트와 같게 지정) once in Initial setup.

---

## 6. Finishing in the browser: Admin console › Initial setup

| Item | What to do |
|---|---|
| Site URL | `https://lab.example.com`; "Use this address" fills in the address you are on. Base of every student URL |
| SSH host | Usually the domain; the gateway's address if you use one |
| Student default password | Used for first login and resets. Changing it also updates accounts still on the old default |
| Site name · logo | Default RWS; upload a logo in Settings |
| Default workspace image | "Build images" if missing |
| nginx · systemd config | "Apply config" if it differs from the templates (restored automatically if `nginx -t` fails) |
| Codex auto-update | "Turn on" |
| Workspace isolation | "Apply now" if the rules are missing |
| External SSH ports / forwarding check | Chapter 5 |

Next:
- Settings › Default resources (memory, CPU, disk), notice
- Workspace images › additional images ([workspace-image.en.md](workspace-image.en.md))
- Students who log in create an access request → approve it under Instances and their container is created
- Go through the operator checklist in [docs/security.en.md](security.en.md) (admin password, default password, fail2ban whitelist, HTTPS)

---

## 7. Values only `.env` can change

After changing: `sudo scripts/render-deploy.sh --install && sudo systemctl restart rws` (full list in `.env.example`).

| Variable | Default | Notes |
|---|---|---|
| `RWS_USER_COUNT` | 19 | Accounts user00 … user{N−1}. **Only increase it**; to decrease, remove the extra accounts' containers first |
| `RWS_PORT` | 8100 | Control plane port on 127.0.0.1 |
| `RWS_DATA_MOUNT` | /srv/rws-data | Change together with chapters 2–3 |
| `RWS_SUBNET` | 172.30.0.0/24 | Change if it overlaps another network on the server; existing containers need a reset |
| `RWS_NETWORK_MTU` | 1400 | Chapter 3 |
| `RWS_LANG` | ko | Initial UI language (`ko`/`en`). Can be changed in the console under Settings › Language |
| `RWS_TZ` | Asia/Seoul | Time zone of workspaces (rebuild images), day boundary of statistics, Codex update time (run `render-deploy.sh --install` again) |
| `RWS_APT_MIRROR` | (official) | apt mirror for image builds, e.g. `http://mirror.kakao.com` in Korea |
| `RWS_IMAGE_UPLOAD_MAX_MB` | 8192 | Console image upload limit |
| `RWS_ADMIN_PASSWORD` | (random) | Used only when the database is first created |

`RWS_DOMAIN`, `RWS_SITE_URL`, `RWS_SSH_HOST`, `RWS_DEFAULT_PASSWORD`, `RWS_BRAND` and `RWS_LANG` are only **initial values**; once saved in the console, the console value wins.

---

## 8. Troubleshooting

| Symptom | Check |
|---|---|
| Portal does not open (502 / connection refused) | `sudo systemctl status rws`, `sudo tail -50 /srv/rws-data/app/rws.log`, `sudo nginx -t` |
| Login loops back to the login page | Visiting over http with `RWS_COOKIE_SECURE=1` → use `auto` |
| Student site returns 502 | The app is not running or listens on an address other than `0.0.0.0`. Check the port in the portal's deploy tab |
| Container creation fails with `storage-opt is supported only for overlay over xfs with 'pquota'` | Chapters 2–3: Docker data must be on prjquota XFS |
| Internet slow or stalling inside workspaces | MTU, chapter 3 |
| SSH forwarding check says "no response" | Chapter 5: firewall, security group, gateway forwarding |
| Admin password lost | `cd ~/rws && sudo .venv/bin/python -c "from app import db, auth; db.init(); db.ex(\"UPDATE users SET password_hash=?, must_change=1 WHERE username='admin'\", (auth.hash_password('TemporaryPassword1'),))"`, then log in with `TemporaryPassword1` |
| Image build fails | `/srv/rws-data/app/image-build.log`. For apt mirror problems, clear or change `RWS_APT_MIRROR` |

## 9. Backup, update, removal

**Backup**: `/srv/rws-data/app/rws.db` (accounts, settings, records) and `/srv/rws-data/homes/` (student files). Records can also be exported as JSON from Admin console › Activity analytics.
```bash
sudo sqlite3 /srv/rws-data/app/rws.db ".backup /root/rws-$(date +%F).db"
sudo tar czf /root/rws-homes-$(date +%F).tgz -C /srv/rws-data homes
```

**Update**
```bash
cd ~/rws && git pull && .venv/bin/pip install -r requirements.txt
sudo scripts/render-deploy.sh --install && sudo systemctl restart rws
```
Workspace containers are not restarted. New images and container-level security settings (such as dropped capabilities) apply when an account's container is recreated: "Reset" (초기화), "Change image", or saving its resources.

**Removal**
```bash
sudo systemctl disable --now rws rws-codex-update.timer
sudo docker rm -f $(sudo docker ps -aq --filter label=rws=1)
sudo rm /etc/nginx/sites-enabled/rws /etc/systemd/system/rws*.service /etc/systemd/system/rws-codex-update.timer
sudo systemctl daemon-reload && sudo systemctl reload nginx
# To delete the data too: remove the /srv/rws-data line from /etc/fstab → sudo umount /srv/rws-data → delete the image file
```

## 10. Migrating from GWS to RWS

From v1.1 the internal name changed from `gws` to `rws` (service `rws.service`, data `/srv/rws-data`, images `rws-workspace:*`, network `rws-net`, variables `RWS_*`, project folder `~/rws`). The site name shown on screen comes from `RWS_BRAND` or the console and is unaffected.

Servers installed with v1.0 (`gws` names) run the migration script once after pulling the code:
```bash
cd ~/gws && git pull
sudo scripts/migrate-gws-to-rws.sh --dry-run   # preview
sudo scripts/migrate-gws-to-rws.sh             # portal and workspaces stop for a few minutes
cd ~/rws
```
- Steps: stop services → delete workspace containers (homes kept) → rename images → move the data volume `/var/lib/gws-xfs.img` / `/srv/gws-data` to the `rws` names and fix `/etc/fstab` and Docker `data-root` → rename `gws.db` / `gws.log` → move `~/gws` to `~/rws`, `GWS_` → `RWS_` in `.env` → install and start nginx/systemd under the new names.
- All web sessions are logged out (the cookie name changes). Approved accounts' containers are recreated from their home directories on the next start, so packages installed with apt outside home must be reinstalled.
- Old names keep working: `GWS_*` in `.env`; `GWS_USER`, `GWS_UID`, `/etc/ssh/gws_keys` in custom images; `~/.gws/autostart` and `~/.config/gws/no-agent-sync` in homes; `GWS:BEGIN` blocks in files.
