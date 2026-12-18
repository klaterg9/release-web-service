# Building a workspace image

Requirements for images added in Admin console › **Workspace images (워크스페이스 이미지)**. 한국어: [workspace-image.ko.md](workspace-image.ko.md)

The portal **drives student containers from the outside**: it creates the account, sets the password, edits the SSH configuration and starts apps automatically.
A container built from an image that breaks the rules below will lack SSH access, passwords, autostart or login records.

> **Easiest: build on the basic image.** Starting `FROM rws-workspace:basic` already satisfies everything below;
> just install what you need.

```dockerfile
FROM rws-workspace:basic
# e.g. for a Java class
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk maven \
 && apt-get clean && rm -rf /var/lib/apt/lists/*
# Keep the ENTRYPOINT (the basic image's /usr/local/bin/entrypoint.sh)
```

```bash
sudo docker build -t my-java-ws:1 .
# Console › Workspace images › Add image › Local image › my-java-ws:1
```

---

## Requirements

### 1. Platform
- Same architecture as the server (e.g. **linux/amd64**). On Apple Silicon, build with `docker build --platform linux/amd64`.
- Debian/Ubuntu based images are recommended; `useradd`, `chpasswd` and the `sudo` group must work as usual.

### 2. What the entrypoint does (on every container start)
The portal passes these variables when it creates the container:

| Variable | Example | Meaning |
|---|---|---|
| `RWS_USER` | `user01` | Student account name |
| `RWS_UID` | `2001` | UID and GID of the account. Files in the home directory are owned by this number, so it must match |
| `TZ` | `Asia/Seoul` | Time zone |

The entrypoint must, in order (reference: `workspace/entrypoint.sh`):

1. Create host keys in `/etc/ssh/rws_keys/` if missing (`ssh_host_ed25519_key`, `ssh_host_rsa_key`). The portal bind-mounts this folder, so keys survive a reset.
2. Create the account if missing: group and user with UID/GID = `RWS_UID`, home `/home/$RWS_USER`, shell `/bin/bash`, member of **`sudo`**.
3. If the home has no `.bashrc`, copy `/etc/skel`, and set the home's owner to `RWS_UID`. The home is the student's disk mounted by the portal (with a quota).
4. **Finally `exec /usr/sbin/sshd -D -e`** to run sshd in the foreground.
   - `-e` sends logs to stderr → the portal reads `Accepted ... for user01` from `docker logs` to record SSH logins.
   - If the entrypoint exits or starts sshd in the background, the container stops immediately.

### 3. SSH configuration (`/etc/ssh/sshd_config`)
- `Port 22`
- `HostKey /etc/ssh/rws_keys/ssh_host_ed25519_key`, `HostKey /etc/ssh/rws_keys/ssh_host_rsa_key`
- `PasswordAuthentication yes`: students log in with the SSH password shown in the portal. Keep `PubkeyAuthentication yes` on too.
- `UsePAM yes`, `PermitRootLogin no`
- The PID file must be in the default place (`/run/sshd.pid`) and `/run/sshd` must exist.
- On every start the portal inserts `AllowUsers <account>` and other hardening at the **top** of this file, validates it with `sshd -t` and reloads with `kill -HUP`. The file must be writable and pass `sshd -t`.

### 4. Required programs
| Program | Used for |
|---|---|
| `bash` | Account shell, autostart |
| `sudo` | Students installing packages (`sudo` group) |
| `chpasswd` (passwd package) | Setting and reissuing SSH passwords |
| `tmux` | `~/.rws/autostart` (session `autostart`) |
| `python3` | Updating the AI environment brief (`AGENTS.md`, `CLAUDE.md`) |
| `sed`, `mktemp`, `cmp` (diffutils), `pgrep` (procps) | Applying SSH hardening, status checks |
| `openssh-server` (`/usr/sbin/sshd`) | SSH |

### 5. Do not
- Change `USER` to a non-root user: the entrypoint must run as root to create the account.
- Serve SSH on a port other than 22.
- Put files under `/home` in the image: the student's home disk is mounted on top and hides them. Use `/etc/skel` for default files.
- Make the image very large: each account has a system-area limit (default 512 MB), and everything installed uses server disk.

### 6. Capability restrictions
Workspaces run with Docker's default capabilities **minus `NET_RAW`** (to prevent packet forgery on the shared bridge). Programs that need raw sockets (`tcpdump`, `nmap -sS`, …) do not work.
Executables that demand `cap_net_raw` through file capabilities (`setcap`) fail to start at all; remove it in your image with `setcap -r <file>`. The basic image already does this for `ping`, which then uses unprivileged ICMP sockets. The registration check runs with the same restriction.

---

## Recommendations
- **AI tool**: the AI tool chosen when adding the image (Codex / Claude Code) selects the student guide and the `AGENTS.md` text. For images with the Codex CLI, build on `rws-workspace:codex` and choose Codex.
- **Student brief**: the AI environment brief describes the server as "Ubuntu 22.04 · Node.js 22 · Python 3.10", which is accurate for images built on the basic image.
- **Login banner**: add a line about the image's tools to `/etc/motd` so students see it when they SSH in.
- **Tags**: after registering a local image, rebuilding under the same tag affects containers created afterwards (change image, reset, resource changes). Registering a new tag (`:1`, `:2`) makes changes easier to tell apart.

## Checks at registration
The console starts a test container without network and refuses the image if any check fails (re-run with "Check" in the list):

1. Same architecture as the server
2. sshd running within 40 seconds (if the container exits, its last log lines are shown)
3. Account created from `RWS_USER`/`RWS_UID`
4. Host keys in `/etc/ssh/rws_keys`, `/etc/ssh/sshd_config` present
5. bash, sudo, chpasswd, tmux, python3, sed, mktemp and cmp present
6. SSH hardening can be applied the way the portal does it (`sshd -t` passes, reload via `/run/sshd.pid`)

## Uploading a file
```bash
docker save my-java-ws:1 | gzip > my-java-ws.tar.gz   # exactly one image
```
Console › Add image › File upload. The maximum size is `RWS_IMAGE_UPLOAD_MAX_MB` (default 8 GB).
For large images, pushing to a registry (`ghcr.io` etc.) and using the registry method is faster and more reliable.
