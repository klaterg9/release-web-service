"""Workspace container lifecycle, disk quotas and network isolation."""
import logging
import shutil
import subprocess
import threading
from collections import defaultdict

import docker
from docker.errors import APIError, NotFound

from . import config, db, images

log = logging.getLogger("rws.docker")
_client = None
_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)


class InstanceError(Exception):
    pass


def client() -> docker.DockerClient:
    global _client
    if _client is None:
        _client = docker.from_env(timeout=120)
    return _client


def lock(username: str) -> threading.Lock:
    return _locks[username]


def _run(cmd, input_=None, check=True):
    r = subprocess.run(cmd, input=input_, capture_output=True, text=True, timeout=120)
    if check and r.returncode != 0:
        raise InstanceError(f"{cmd[0]} failed: {r.stderr.strip() or r.stdout.strip()}")
    return r


# ---- host setup -----------------------------------------------------------

def ensure_network():
    try:
        client().networks.get(config.NETWORK)
    except NotFound:
        ipam = docker.types.IPAMConfig(pool_configs=[
            docker.types.IPAMPool(subnet=config.SUBNET, gateway=config.GATEWAY)])
        client().networks.create(config.NETWORK, driver="bridge", ipam=ipam, options={
            "com.docker.network.bridge.name": config.BRIDGE_IFACE,
            # Students must not reach each other's containers directly.
            "com.docker.network.bridge.enable_icc": "false",
            # Host NIC MTU is 1400; a 1500 bridge stalls TCP to the internet.
            "com.docker.network.driver.mtu": config.NETWORK_MTU,
        })


FIREWALL_RULES = [
    # New connections from workspaces to the host itself (admin API, host sshd) are dropped.
    ("INPUT", ["-i", config.BRIDGE_IFACE, "-p", "udp", "--dport", "53", "-j", "ACCEPT"]),
    ("INPUT", ["-i", config.BRIDGE_IFACE, "-m", "conntrack", "--ctstate", "NEW", "-j", "DROP"]),
    # ...and so are new connections into private networks (cloud VPC etc.).
    ("DOCKER-USER", ["-i", config.BRIDGE_IFACE, "-d", "10.0.0.0/8", "-m", "conntrack", "--ctstate", "NEW", "-j", "DROP"]),
    ("DOCKER-USER", ["-i", config.BRIDGE_IFACE, "-d", "172.16.0.0/12", "-m", "conntrack", "--ctstate", "NEW", "-j", "DROP"]),
    ("DOCKER-USER", ["-i", config.BRIDGE_IFACE, "-d", "192.168.0.0/16", "-m", "conntrack", "--ctstate", "NEW", "-j", "DROP"]),
    ("DOCKER-USER", ["-i", config.BRIDGE_IFACE, "-d", "100.64.0.0/10", "-m", "conntrack", "--ctstate", "NEW", "-j", "DROP"]),
    ("DOCKER-USER", ["-i", config.BRIDGE_IFACE, "-d", "169.254.0.0/16", "-m", "conntrack", "--ctstate", "NEW", "-j", "DROP"]),
]


def ensure_firewall():
    # Insert in reverse so the final chain order matches the list order.
    for chain, rule in reversed(FIREWALL_RULES):
        if _run(["iptables", "-C", chain] + rule, check=False).returncode != 0:
            _run(["iptables", "-I", chain, "1"] + rule, check=False)


# ---- quotas ---------------------------------------------------------------

def home_dir(username):
    return config.HOMES_DIR / username


def set_home_quota(username: str, mb: int):
    pid = config.QUOTA_PROJECT_BASE + config.user_index(username)
    d = home_dir(username)
    _run(["xfs_quota", "-x", "-c", f"project -s -p {d} {pid}", str(config.DATA_MOUNT)])
    _run(["xfs_quota", "-x", "-c", f"limit -p bhard={int(mb)}m {pid}", str(config.DATA_MOUNT)])


def home_usage() -> dict[str, int]:
    """Bytes used per username, from XFS project accounting."""
    r = _run(["xfs_quota", "-x", "-c", "report -p -n -b -N", str(config.DATA_MOUNT)], check=False)
    out = {}
    for line in r.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[0].startswith("#"):
            pid = int(parts[0][1:])
            idx = pid - config.QUOTA_PROJECT_BASE
            if 0 <= idx < config.USER_COUNT:
                out[f"user{idx:02d}"] = int(parts[1]) * 1024
    return out


# ---- containers -----------------------------------------------------------

def get_container(username):
    try:
        return client().containers.get(config.container_name(username))
    except NotFound:
        return None


def _image_key(c, refs=None) -> str:
    """Image the container was actually created from, as an images key when known."""
    ref = c.attrs.get("Config", {}).get("Image", "")
    return (refs if refs is not None else images.ref_map()).get(ref, ref)


def state(username) -> dict:
    c = get_container(username)
    if not c:
        return {"exists": False, "status": "none"}
    st = c.attrs.get("State", {})
    return {
        "exists": True,
        "status": st.get("Status"),            # running / exited / created / restarting
        "started_at": st.get("StartedAt"),
        "oom_killed": st.get("OOMKilled", False),
        "restart_count": c.attrs.get("RestartCount", 0),
        "id": c.short_id,
        "image": _image_key(c),
    }


def all_states() -> dict[str, dict]:
    out = {}
    refs = images.ref_map()
    for c in client().containers.list(all=True, filters={"label": "rws=1"}):
        name = c.name
        if not name.startswith(config.CONTAINER_PREFIX):
            continue
        u = name[len(config.CONTAINER_PREFIX):]
        st = c.attrs.get("State", {})
        out[u] = {"exists": True, "status": st.get("Status"), "started_at": st.get("StartedAt"),
                  "oom_killed": st.get("OOMKilled", False), "id": c.short_id,
                  "pid": st.get("Pid"), "full_id": c.id, "image": _image_key(c, refs)}
    return out


def _create(username, user):
    uid = config.UID_BASE + config.user_index(username)
    hd = home_dir(username)
    kd = config.HOSTKEYS_DIR / username
    hd.mkdir(parents=True, exist_ok=True)
    kd.mkdir(parents=True, exist_ok=True)
    shutil.chown(hd, uid, uid)
    set_home_quota(username, user["home_quota_mb"])
    ensure_network()
    networking = client().api.create_networking_config({
        config.NETWORK: client().api.create_endpoint_config(ipv4_address=config.container_ip(username))
    })
    host_config = client().api.create_host_config(
        port_bindings={22: ("0.0.0.0", user["ssh_port"])},
        binds=[f"{hd}:/home/{username}:rw", f"{kd}:/etc/ssh/rws_keys:rw",
               f"{kd}:/etc/ssh/gws_keys:rw"],   # gws_keys: images built before the RWS rename
        mem_limit=f"{user['mem_mb']}m",
        memswap_limit=f"{_memswap_mb(user['mem_mb'])}m",
        nano_cpus=int(float(user["cpus"]) * 1e9),
        pids_limit=1024,
        # No raw sockets: a workspace could otherwise ARP-spoof another student's address on the
        # shared bridge and receive its traffic. ping still works (ICMP datagram sockets; the
        # images drop ping's file capability).
        cap_drop=config.WORKSPACE_CAP_DROP,
        storage_opt={"size": f"{user['rootfs_mb']}M"},
        restart_policy={"Name": "unless-stopped"},
        init=True,
        log_config={"Type": "json-file", "Config": {"max-size": "5m", "max-file": "2"}},
        network_mode=config.NETWORK,
    )
    client().api.create_container(
        images.ref(user["image"]), name=config.container_name(username), hostname=username,
        environment={"RWS_USER": username, "RWS_UID": str(uid), "TZ": config.TZ,
                     "GWS_USER": username, "GWS_UID": str(uid)},   # GWS_*: images from before the rename
        ports=[22], host_config=host_config, networking_config=networking,
        labels={"rws": "1", "rws.user": username},
    )


# ---- memory: RAM limit + swap burst ----------------------------------------
# RAM is capped at the account limit (memory.max). Past it the kernel swaps that
# container out instead of killing it, up to mem_burst_mb of swap (memory.swap.max);
# only when that is full too is the process OOM-killed. A short spike (npm install,
# a build) slows down but survives. memory.high is deliberately not used: once a
# container is over it and has no swap left, the kernel throttles it indefinitely
# (it never reaches memory.max, so it hangs instead of being killed).

def mem_burst_mb() -> int:
    return max(0, int(db.get_settings().get("mem_burst_mb") or 0))


def _memswap_mb(mem_mb) -> int:
    """Docker's MemorySwap is RAM + swap."""
    return int(mem_mb) + mem_burst_mb()


def apply_mem_all():
    """Re-apply limits to every workspace, e.g. after the burst setting changed."""
    for u in db.q("SELECT username, mem_mb, cpus FROM users WHERE role='user'"):
        try:
            apply_resources(u["username"], u["mem_mb"], u["cpus"])
        except Exception as e:
            log.warning("memory limits for %s: %s", u["username"], e)


def _apply_password(username, password):
    _run(["docker", "exec", "-i", config.container_name(username), "chpasswd"],
         input_=f"{username}:{password}\n")


# sshd hardening, written as the first lines of sshd_config (first value wins in sshd).
# Students and scanners share the gateway's source IP, so limits are per account/connection.
_HARDEN_SCRIPT = r"""
set -e
f=/etc/ssh/sshd_config
tmp=$(mktemp)
{ printf '# RWS-HARDEN BEGIN (managed by the RWS control plane)\n'
  printf 'AllowUsers %s\nMaxAuthTries 3\nLoginGraceTime 20\nMaxStartups 10:30:30\n' "$1"
  printf '# RWS-HARDEN END\n'
  sed '/^# RWS-HARDEN BEGIN/,/^# RWS-HARDEN END/d' "$f"; } > "$tmp"
sshd -t -f "$tmp"
if ! cmp -s "$tmp" "$f"; then
  cat "$tmp" > "$f"
  kill -HUP "$(cat /run/sshd.pid)"   # reload the listener only; open sessions stay
fi
rm -f "$tmp"
"""


def harden_sshd(username):
    _run(["docker", "exec", config.container_name(username), "sh", "-c", _HARDEN_SCRIPT, "sh", username])


def harden_all():
    for u, st in all_states().items():
        if st["status"] == "running" and u in config.USERNAMES:
            try:
                harden_sshd(u)
            except InstanceError:
                pass


def _wait_user_ready(username, tries=20):
    import time
    for _ in range(tries):
        r = _run(["docker", "exec", config.container_name(username), "id", "-u", username], check=False)
        if r.returncode == 0:
            return
        time.sleep(0.5)
    raise InstanceError("container did not finish provisioning in time")


def _user(username):
    u = db.q1("SELECT * FROM users WHERE username=? AND role='user'", (username,))
    if not u:
        raise InstanceError("unknown user")
    return u


def start(username):
    """Create (if needed) and start the workspace, then sync its password."""
    with lock(username):
        u = _user(username)
        c = get_container(username)
        if c is None:
            _create(username, u)
            c = get_container(username)
        if c.status != "running":
            try:
                c.start()
            except APIError as e:
                raise InstanceError(f"start failed: {e.explanation}")
        _wait_user_ready(username)
        _apply_password(username, u["ssh_password"])
        harden_sshd(username)


def stop(username):
    with lock(username):
        c = get_container(username)
        if c and c.status in ("running", "restarting"):
            c.stop(timeout=10)


def restart(username):
    with lock(username):
        c = get_container(username)
    if not c:
        return start(username)
    c.restart(timeout=10)
    _wait_user_ready(username)
    _apply_password(username, _user(username)["ssh_password"])
    harden_sshd(username)


def remove_container(username):
    c = get_container(username)
    if c:
        c.remove(force=True)


def recreate(username, start_after=True):
    """Rebuild the container (new port / disk size) while keeping the home directory."""
    with lock(username):
        remove_container(username)
    if start_after:
        start(username)


def reset(username, start_after=True):
    """Factory reset: delete container and wipe the home directory (host keys are kept)."""
    with lock(username):
        remove_container(username)
        hd = home_dir(username)
        if hd.exists():
            shutil.rmtree(hd)
    if start_after:
        start(username)


def apply_resources(username, mem_mb, cpus):
    c = get_container(username)
    if c:
        # docker-py's update() has no nano_cpus, so call the Engine API directly.
        api = client().api
        res = api._post_json(api._url("/containers/{0}/update", c.id),
                             data={"Memory": int(mem_mb) * 1024 * 1024, "MemorySwap": _memswap_mb(mem_mb) * 1024 * 1024,
                                   "NanoCpus": int(float(cpus) * 1e9)})
        api._raise_for_status(res)


def set_password(username, password):
    c = get_container(username)
    if c and c.status == "running":
        _apply_password(username, password)


def logs(username, tail=300) -> str:
    c = get_container(username)
    if not c:
        return ""
    return c.logs(tail=tail, timestamps=True).decode(errors="replace")


# ---- app autostart --------------------------------------------------------
# Apps students launch by hand (tmux, nohup) die with the container, e.g. on a host reboot.
# ~/.rws/autostart lists one shell command per line ('#' comments allowed); each runs in its own
# window of the tmux session "autostart" as the student, so `tmux attach -t autostart` shows it.

AUTOSTART_SESSION = "autostart"
AUTOSTART_RECENT_SEC = 900   # control-plane boot only catches up on containers started this recently

_AUTOSTART_SCRIPT = r"""
f="$HOME/.rws/autostart"
[ -f "$f" ] || f="$HOME/.gws/autostart"   # location before the RWS rename
[ -f "$f" ] || { echo "none"; exit 0; }
s="$1"
if tmux has-session -t "=$s" 2>/dev/null; then echo "already"; exit 0; fi
export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"
cd "$HOME"
n=0
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  trimmed="${line#"${line%%[![:space:]]*}"}"
  case "$trimmed" in ''|'#'*) continue ;; esac
  n=$((n + 1))
  # The window falls back to a shell when the app exits, so its error stays visible.
  if [ "$n" -eq 1 ]; then
    tmux new-session -d -s "$s" -n "app$n" -c "$HOME" bash -lc "$trimmed; exec bash"
  else
    tmux new-window -d -t "=$s:" -n "app$n" -c "$HOME" bash -lc "$trimmed; exec bash"
  fi
done < "$f"
echo "started $n"
"""


def run_autostart(username) -> str:
    """Start the student's ~/.rws/autostart commands unless the session already exists."""
    _wait_user_ready(username)
    r = _run(["docker", "exec", "-u", username, "-e", f"HOME=/home/{username}", "-w", f"/home/{username}",
              config.container_name(username), "bash", "-c", _AUTOSTART_SCRIPT, "bash", AUTOSTART_SESSION],
             check=False)
    result = (r.stdout.strip() or r.stderr.strip() or f"exit {r.returncode}")
    if r.returncode != 0:
        raise InstanceError(f"autostart failed: {result}")
    if result.startswith("started"):
        db.log_event("instance.autostart", actor="system", username=username, result=result)
    return result


def _autostart_safe(username):
    try:
        run_autostart(username)
    except Exception:
        import logging
        logging.getLogger("rws").exception("autostart failed for %s", username)


def autostart_recent():
    """After a control-plane restart: catch up on workspaces that started while it was down."""
    import datetime as dt
    now = dt.datetime.now(dt.timezone.utc)
    for c in client().containers.list(filters={"label": "rws=1", "status": "running"}):
        u = c.labels.get("rws.user")
        started = c.attrs.get("State", {}).get("StartedAt", "")
        try:
            t = dt.datetime.fromisoformat(started[:26].rstrip("Z") + "+00:00")
        except ValueError:
            continue
        if u in config.USERNAMES and (now - t).total_seconds() < AUTOSTART_RECENT_SEC:
            threading.Thread(target=_autostart_safe, args=(u,), daemon=True).start()


def watch_starts():
    """Run autostart whenever a workspace container starts (reboot, restart policy, console)."""
    import logging
    import time
    log = logging.getLogger("rws")

    def loop():
        while True:
            try:
                events = docker.from_env(timeout=None).events(
                    decode=True, filters={"type": "container", "event": "start", "label": "rws=1"})
                for ev in events:
                    u = (ev.get("Actor", {}).get("Attributes", {}) or {}).get("rws.user")
                    if u in config.USERNAMES:
                        threading.Thread(target=_autostart_safe, args=(u,), daemon=True).start()
            except Exception:
                log.exception("docker event watch failed; retrying")
            time.sleep(3)
    threading.Thread(target=loop, name="rws-autostart-watch", daemon=True).start()


def image_info() -> dict:
    out = {}
    for r in images.all_rows():
        d = images.docker_info(r["ref"])
        out[r["key"]] = {"name": r["ref"], **({k: d[k] for k in ("id", "created", "size")} if d else {})}
    return out
