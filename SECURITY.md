# Security

RWS lets **many students share one server and publish the web apps they build under the same address as the portal**.
That gives three boundaries to protect:

1. Student ↔ student: no access to another student's container, files or traffic.
2. Student app ↔ portal: an app running on the same origin must not be able to take over a portal login, especially an admin's.
3. Student ↔ host and internal network: nothing inside a container may reach the host itself or the cloud's private network.

Architecture: [docs/architecture.en.md](docs/architecture.en.md). 한국어: [docs/security.md](docs/security.md)

## Reporting a vulnerability

Please do not open a public issue. Use **Security › Report a vulnerability** on the GitHub repository (private advisory)
and include steps to reproduce, the impact, and the version (`APP_VERSION` in `app/config.py`).

## 1. Measures in place

### Student ↔ student
| Measure | Implementation |
|---|---|
| No container-to-container traffic | Bridge option `enable_icc=false` |
| No packet forgery | Workspaces run without `NET_RAW`, so there are no raw sockets for ARP/IP spoofing on the shared bridge. The images remove ping's file capability; ping uses unprivileged ICMP sockets |
| Separate files | Only the account's own home directory is mounted; XFS quotas limit its size |
| Separate resources | Memory (RAM + swap allowance), CPU, 1024 processes, system-area size |
| SSH | Per container `AllowUsers <own account>`, `PermitRootLogin no`, `MaxAuthTries 3` |

### Student app ↔ portal (same origin)
| Measure | Implementation |
|---|---|
| Session cookie never reaches student apps | nginx removes it from proxied requests. The cookie is `HttpOnly`, `SameSite=Strict`, and over https `__Host-` + `Secure` |
| CSRF token | Every API call requires `X-CSRF-Token`. The token is only embedded when a portal page is opened directly (`Sec-Fetch-Mode: navigate`), so a student app's `fetch` cannot obtain it |
| No framing | `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Cross-Origin-Opener-Policy: same-origin` |
| Service worker scope | `Service-Worker-Allowed` is stripped from student responses, so a student's service worker cannot control paths outside `/user01/` |
| No forced logout | `Clear-Site-Data` is stripped from student responses |
| Uploaded logo | Served with `Content-Security-Policy: default-src 'none'`, so an SVG opened directly cannot run script |

### Student ↔ host and internal network
| Measure | Implementation |
|---|---|
| No new connections to the host | `INPUT -i rws-br0` drops new connections except DNS (53/udp): no access to the control-plane API or the host sshd |
| No private networks | `DOCKER-USER` drops new connections to 10/8, 172.16/12, 192.168/16, 100.64/10 (CGNAT) and 169.254/16 (cloud metadata) |
| Docker socket | Never mounted into containers |
| Control plane | Listens on `127.0.0.1` only, reachable through nginx |

### Accounts and data
| Measure | Implementation |
|---|---|
| Portal passwords | PBKDF2-SHA256, 240,000 rounds, salted. **8–64 characters**; the default password and the username are refused. Logging in with the default password forces a change |
| Lockout | 10 consecutive failures lock an account for 5 minutes |
| Sessions | Random tokens, only SHA-256 hashes stored, 12 hours. Changing the password ends all other sessions |
| Initial admin password | Random unless `RWS_ADMIN_PASSWORD` is set; written to the log once |
| Data directory | `/srv/rws-data/app` (database, logs, uploads) is mode 700, root only |
| `.env` | Mode 600, set by the installer |
| New student accounts | Until an admin approves the account, no container is started and no URL is routed. Disabling or revoking stops the container |

### SSH brute force (fail2ban)
Four jails (`sshd`, `rws-ssh`, `rws-ssh-invalid`, `rws-ssh-slow`) and a blacklist chain (`RWS-BLOCK`). **All jails are off after installation**:
behind a gateway, NAT or school Wi-Fi every student appears as one IP, and banning it locks everyone out. Follow the checklist below.

## 2. Operator checklist

After installation
- [ ] Every item in Admin console › **Initial setup** passes
- [ ] Change the admin password (8+ characters)
- [ ] Change the student default password from `change-me`
- [ ] If the portal is reachable from the internet: **HTTPS** (gateway or certbot) and `RWS_COOKIE_SECURE=1`
- [ ] Add shared IPs (school Wi-Fi public IP, gateway/NAT addresses) to the whitelist under Access blocking, then enable the jails
- [ ] Allow the server's own port 22 only from administrator IPs in the cloud security group

While running
- [ ] **Disable** accounts that are not in use (login, container and URLs all turn off)
- [ ] Update regularly: `git pull` → `render-deploy.sh --install` → `systemctl restart rws` ([install.en.md](docs/install.en.md) chapter 9)
- [ ] Image updates: the Codex image is rebuilt automatically when a new Codex version appears, but its Ubuntu layer comes from the build cache. About once a month, rebuild without cache:
  ```bash
  cd ~/rws/workspace && sudo docker build --pull --no-cache --target basic -t rws-workspace:basic . && sudo docker build --target codex -t rws-workspace:codex .
  ```
  (pass `--build-arg BRAND=… APT_MIRROR=… TZ=…` to match `.env`). New images apply when each account's container is recreated.
- [ ] Back up `rws.db` and `homes/` ([install.en.md](docs/install.en.md) chapter 9)
- [ ] Watch the event log for spikes in `auth.login_failed` and `ssh.scan`

## 3. Known limitations

Accepted by design or not yet addressed. Consider extra measures for your environment.

| Item | Detail | Mitigation |
|---|---|---|
| Students have `sudo` inside their container | Needed for the lab (installing packages). Container root is host UID 0 (no user-namespace remapping), so a kernel vulnerability could allow an escape | Keep the host kernel patched. Docker `userns-remap` is possible but changes ownership of existing homes |
| The control plane runs as root | It drives Docker, iptables, XFS quotas and nginx reloads directly | Listens on 127.0.0.1 only; every API call needs a session and a CSRF token |
| SSH passwords stored in plain text | Kept so the student portal can display them | Data directory is mode 700. Encourage SSH keys (the "Codex app" guide) |
| `Set-Cookie` from student apps | A student app can set a cookie with the portal's cookie name and log a visitor into **the student's own account** (not an admin takeover) | Admins can open student sites in a separate browser profile. The real fix is serving student apps from a separate (sub)domain |
| Login throttling is per account | No per-IP limit: behind a gateway every user shares one IP | Account lockout (10 failures / 5 min), forced change of the default password, approval before use |
| Lockout as a nuisance | Ten wrong passwords lock someone else's account for 5 minutes | Unlocks automatically; admins can reset the password |
| No HSTS from the app | The portal supports both http and https | For HTTPS-only sites, set HSTS on the gateway |
| Student content | What students publish is their responsibility | `/releases` lists only approved accounts whose app is answering; disable an account to take a site down |
