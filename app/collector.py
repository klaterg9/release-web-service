"""Background collection: host/container metrics, SSH activity, proxy traffic, docker events."""
import logging
import os
import re
import threading
import time
from collections import defaultdict
from pathlib import Path

import psutil

from . import config, db, docker_mgr, fail2ban

log = logging.getLogger("rws.collector")

SSH_ACCEPT = re.compile(r"Accepted (\w+) for (\S+) from (\S+) port (\d+)")
SSH_FAIL = re.compile(r"Failed (\w+) for (?:invalid user )?(\S+) from (\S+) port")
SSH_CLOSE = re.compile(r"Disconnected from user (\S+) (\S+) port")

# Latest snapshot, served by /api/admin/monitor/current without hitting the DB.
latest = {"host": None, "containers": {}, "ts": 0}

_prev_cpu: dict[str, tuple[float, float]] = {}
_prev_net: dict[str, tuple[float, int, int]] = {}
_prev_host_net = None


def _memory_stat(cg: Path, key: str) -> int:
    try:
        for line in (cg / "memory.stat").read_text().splitlines():
            k, v = line.split()
            if k == key:
                return int(v)
    except (OSError, ValueError):
        pass
    return 0


def _read_int(path: Path, default=0):
    try:
        v = path.read_text().strip()
        return default if v == "max" else int(v)
    except Exception:
        return default


def _cgroup_dir(full_id: str) -> Path:
    return Path(f"/sys/fs/cgroup/system.slice/docker-{full_id}.scope")


def _cpu_usage_usec(cg: Path) -> int:
    try:
        for line in (cg / "cpu.stat").read_text().splitlines():
            k, v = line.split()
            if k == "usage_usec":
                return int(v)
    except Exception:
        pass
    return 0


def _proc_net(pid: int) -> tuple[int, int]:
    rx = tx = 0
    try:
        for line in Path(f"/proc/{pid}/net/dev").read_text().splitlines()[2:]:
            name, data = line.split(":", 1)
            if name.strip() == "lo":
                continue
            f = data.split()
            rx += int(f[0])
            tx += int(f[8])
    except Exception:
        pass
    return rx, tx


def _ssh_sessions(pid: int, username: str) -> int:
    try:
        n = 0
        for p in psutil.Process(pid).children(recursive=True):
            try:
                cmd = " ".join(p.cmdline())
            except psutil.Error:
                continue
            if cmd.startswith(f"sshd: {username}@"):
                n += 1
        return n
    except psutil.Error:
        return 0


def sample():
    global _prev_host_net
    t = time.time()
    ts = int(t)
    states = docker_mgr.all_states()
    usage = docker_mgr.home_usage()
    users = {u["username"]: u for u in db.q("SELECT username, mem_mb FROM users WHERE role='user'")}

    containers = {}
    rows = []
    for u, st in states.items():
        if u not in users:
            continue
        info = {"status": st["status"], "cpu": 0.0, "mem": 0, "mem_limit": users[u]["mem_mb"] * 1024 * 1024,
                "rx_bps": 0.0, "tx_bps": 0.0, "home_used": usage.get(u, 0), "ssh": 0}
        if st["status"] == "running" and st.get("pid"):
            cg = _cgroup_dir(st["full_id"])
            cpu = _cpu_usage_usec(cg)
            prev = _prev_cpu.get(u)
            if prev and t > prev[0]:
                info["cpu"] = max(0.0, (cpu - prev[1]) / ((t - prev[0]) * 1e6) * 100)
            _prev_cpu[u] = (t, cpu)
            # Same as `docker stats`: reclaimable page cache (e.g. reading the 320MB codex binary)
            # is not working memory and would otherwise make idle workspaces look full.
            info["mem"] = max(0, _read_int(cg / "memory.current") - _memory_stat(cg, "inactive_file"))
            lim = _read_int(cg / "memory.max", 0)
            if lim:
                info["mem_limit"] = lim
            rx, tx = _proc_net(st["pid"])
            pn = _prev_net.get(u)
            if pn and t > pn[0] and rx >= pn[1] and tx >= pn[2]:
                info["rx_bps"] = (rx - pn[1]) / (t - pn[0])
                info["tx_bps"] = (tx - pn[2]) / (t - pn[0])
            _prev_net[u] = (t, rx, tx)
            info["ssh"] = _ssh_sessions(st["pid"], u)
            rows.append((ts, u, info["cpu"], info["mem"], info["mem_limit"], info["rx_bps"],
                         info["tx_bps"], info["home_used"], info["ssh"]))
        else:
            _prev_cpu.pop(u, None)
            _prev_net.pop(u, None)
        containers[u] = info

    vm = psutil.virtual_memory()
    du = psutil.disk_usage("/")
    dd = psutil.disk_usage(str(config.DATA_MOUNT))
    nio = psutil.net_io_counters(pernic=True).get("eth0") or psutil.net_io_counters()
    rx_bps = tx_bps = 0.0
    if _prev_host_net and t > _prev_host_net[0]:
        rx_bps = max(0.0, (nio.bytes_recv - _prev_host_net[1]) / (t - _prev_host_net[0]))
        tx_bps = max(0.0, (nio.bytes_sent - _prev_host_net[2]) / (t - _prev_host_net[0]))
    _prev_host_net = (t, nio.bytes_recv, nio.bytes_sent)
    running = sum(1 for c in containers.values() if c["status"] == "running")
    host = {
        "cpu": psutil.cpu_percent(interval=None), "mem_used": vm.total - vm.available,
        "mem_total": vm.total, "disk_used": du.used, "disk_total": du.total,
        "data_used": dd.used, "data_total": dd.total, "rx_bps": rx_bps, "tx_bps": tx_bps,
        "load1": os.getloadavg()[0], "running": running,
        "ssh_total": sum(c["ssh"] for c in containers.values()),
    }
    db.ex("INSERT OR REPLACE INTO metrics_host VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
          (ts, host["cpu"], host["mem_used"], host["mem_total"], host["disk_used"], host["disk_total"],
           host["data_used"], host["data_total"], host["rx_bps"], host["tx_bps"], host["load1"],
           running, host["ssh_total"]))
    if rows:
        db.exmany("INSERT OR REPLACE INTO metrics_container VALUES(?,?,?,?,?,?,?,?,?)", rows)
    latest.update(host=host, containers=containers, ts=ts)


def collect_ssh_logs():
    """Parse sshd output of each workspace into ssh.* events."""
    cursors = db.kv_get("ssh_log_cursor", {})
    until = int(time.time())
    for u, st in docker_mgr.all_states().items():
        if st["status"] != "running":
            continue
        since = cursors.get(u, until - config.COLLECT_INTERVAL)
        c = docker_mgr.get_container(u)
        if not c or since >= until:
            continue
        try:
            text = c.logs(since=since, until=until, stdout=True, stderr=True).decode(errors="replace")
        except Exception:
            continue
        cursors[u] = until
        fails = defaultdict(int)
        for line in text.splitlines():
            if m := SSH_ACCEPT.search(line):
                db.log_event("ssh.login", username=u, actor=m.group(2), ip=m.group(3), method=m.group(1))
                fail2ban.note_ssh_login(m.group(3))
                db.ex("UPDATE users SET last_ssh_at=? WHERE username=?", (until, u))
            elif m := SSH_FAIL.search(line):
                fails[(m.group(2), m.group(3))] += 1
                fail2ban.log_ssh_failure(u, m.group(2), m.group(3))
            elif m := SSH_CLOSE.search(line):
                db.log_event("ssh.logout", username=u, actor=m.group(1), ip=m.group(2))
        # A wrong password for the account itself is a student; any other login name
        # (root, admin, oracle...) is an internet scanner. Scans are folded into one event.
        scans = defaultdict(int)
        scan_ip = None
        for (who, ip), n in fails.items():
            if who == u:
                db.log_event("ssh.failed", username=u, actor=who, ip=ip, count=n)
            else:
                scans[who] += n
                scan_ip = ip
        if scans:
            top = sorted(scans.items(), key=lambda kv: -kv[1])[:5]
            db.log_event("ssh.scan", username=u, actor="scanner", ip=scan_ip, count=sum(scans.values()),
                         names=len(scans), top=", ".join(f"{k}×{v}" for k, v in top))
    db.kv_set("ssh_log_cursor", cursors)
    fail2ban.save_streaks()


def collect_proxy_log():
    """Tail the nginx proxy access log and aggregate hits per deployment per hour."""
    path = config.NGINX_PROXY_LOG
    if not path.exists():
        return
    st = path.stat()
    cur = db.kv_get("proxy_log_cursor", {"ino": 0, "pos": 0})
    pos = cur["pos"] if cur["ino"] == st.st_ino and cur["pos"] <= st.st_size else 0
    agg = defaultdict(lambda: [0, 0, 0, 0, 0, 0])
    with path.open("rb") as f:
        f.seek(pos)
        data = f.read(20 * 1024 * 1024)
        end = data.rfind(b"\n") + 1
        for raw in data[:end].splitlines():
            parts = raw.decode(errors="replace").split("\t")
            if len(parts) < 4:
                continue
            try:
                ts, status, size, uri = float(parts[0]), int(parts[1]), int(parts[2]), parts[3]
            except ValueError:
                continue
            seg = uri.lstrip("/").split("/", 1)[0]
            user, _, slug = seg.partition("-")
            if user not in config.USERNAMES:
                continue
            a = agg[(int(ts) // 3600 * 3600, user, slug)]
            a[0] += 1
            a[1] += size
            a[2 + min(max(status // 100 - 2, 0), 3)] += 1
    db.kv_set("proxy_log_cursor", {"ino": st.st_ino, "pos": pos + end})
    for (hour, user, slug), a in agg.items():
        db.ex("INSERT INTO proxy_hourly(hour, username, slug, requests, bytes, s2xx, s3xx, s4xx, s5xx) "
              "VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(hour, username, slug) DO UPDATE SET "
              "requests=requests+excluded.requests, bytes=bytes+excluded.bytes, s2xx=s2xx+excluded.s2xx, "
              "s3xx=s3xx+excluded.s3xx, s4xx=s4xx+excluded.s4xx, s5xx=s5xx+excluded.s5xx",
              (hour, user, slug, *a))


def rollup():
    """Fold raw samples into hourly rows (kept forever) and trim old raw data."""
    cur_hour = int(time.time()) // 3600 * 3600
    done = db.kv_get("rollup_hour")
    if done is None:
        first = db.q1("SELECT MIN(ts) m FROM metrics_host")["m"]
        done = (first // 3600 * 3600 - 3600) if first else cur_hour - 3600
    h = done + 3600
    while h < cur_hour:
        db.ex("INSERT OR REPLACE INTO metrics_host_hourly(hour, cpu_avg, cpu_max, mem_avg, mem_max, disk_used, "
              "data_used, rx_bytes, tx_bytes, running_max, ssh_max) "
              "SELECT ?, AVG(cpu), MAX(cpu), AVG(mem_used), MAX(mem_used), MAX(disk_used), MAX(data_used), "
              "SUM(rx_bps) * ?, SUM(tx_bps) * ?, MAX(running), MAX(ssh_total) FROM metrics_host "
              "WHERE ts >= ? AND ts < ? GROUP BY ts / 3600",
              (h, config.COLLECT_INTERVAL, config.COLLECT_INTERVAL, h, h + 3600))
        db.ex("INSERT OR REPLACE INTO metrics_container_hourly(hour, username, cpu_avg, cpu_max, mem_avg, mem_max, "
              "rx_bytes, tx_bytes, home_used, ssh_max, ssh_sec, up_sec) "
              "SELECT ?, username, AVG(cpu), MAX(cpu), AVG(mem), MAX(mem), SUM(rx_bps) * ?, SUM(tx_bps) * ?, "
              "MAX(home_used), MAX(ssh), SUM(ssh) * ?, COUNT(*) * ? "
              "FROM metrics_container WHERE ts >= ? AND ts < ? GROUP BY username",
              (h, config.COLLECT_INTERVAL, config.COLLECT_INTERVAL, config.COLLECT_INTERVAL,
               config.COLLECT_INTERVAL, h, h + 3600))
        db.kv_set("rollup_hour", h)
        h += 3600
    cutoff = int(time.time()) - config.RAW_RETENTION_DAYS * 86400
    db.ex("DELETE FROM metrics_host WHERE ts < ?", (cutoff,))
    db.ex("DELETE FROM metrics_container WHERE ts < ?", (cutoff,))


def _loop():
    psutil.cpu_percent(interval=None)
    n = 0
    while True:
        start = time.time()
        for fn in (sample, collect_ssh_logs, collect_proxy_log):
            try:
                fn()
            except Exception:
                log.exception("collector step %s failed", fn.__name__)
        if n % 20 == 0:
            for fn in (rollup, docker_mgr.ensure_firewall, fail2ban.apply_blacklist):
                try:
                    fn()
                except Exception:
                    log.exception("periodic step %s failed", fn.__name__)
        n += 1
        time.sleep(max(1.0, config.COLLECT_INTERVAL - (time.time() - start)))


def _docker_events():
    while True:
        try:
            for ev in docker_mgr.client().events(decode=True, filters={"type": "container", "label": "rws=1"}):
                action = ev.get("Action") or ev.get("status")
                attrs = ev.get("Actor", {}).get("Attributes", {})
                u = attrs.get("rws.user")
                if action in ("start", "die", "oom"):
                    extra = {"exit_code": attrs.get("exitCode")} if action == "die" else {}
                    db.log_event(f"container.{action}", username=u, actor="docker",
                                 ts=int(ev.get("time", time.time())), **extra)
        except Exception:
            log.exception("docker event stream failed; retrying")
            time.sleep(5)


def start():
    threading.Thread(target=_loop, name="collector", daemon=True).start()
    threading.Thread(target=_docker_events, name="docker-events", daemon=True).start()
