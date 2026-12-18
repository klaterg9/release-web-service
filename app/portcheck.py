"""Verify gateway port forwarding: external port -> this server's internal SSH port.

Running workspaces are identified by their SSH host key (each container has its own).
For accounts whose internal port is idle, a temporary listener answers with a probe
token, so even unprovisioned accounts can be checked before class.
"""
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import config, db, docker_mgr
from .i18n import tr

PROBE = b"RWSPROBE "
TIMEOUT = 4.0
_lock = threading.Lock()


def _pubkey(path: Path) -> str | None:
    try:
        return path.read_text().split()[1]
    except Exception:
        return None


def _known_keys() -> dict[str, str]:
    keys = {}
    for u in config.USERNAMES:
        k = _pubkey(config.HOSTKEYS_DIR / u / "ssh_host_ed25519_key.pub")
        if k:
            keys[k] = u
    host = _pubkey(Path("/etc/ssh/ssh_host_ed25519_key.pub"))
    if host:
        keys[host] = "__host__"
    return keys


def _keyscan(host: str, port: int) -> str | None:
    r = subprocess.run(["ssh-keyscan", "-T", str(int(TIMEOUT)), "-t", "ed25519", "-p", str(port), host],
                       capture_output=True, text=True, timeout=TIMEOUT + 4)
    for line in r.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 3 and parts[1] == "ssh-ed25519":
            return parts[2]
    return None


def _read_banner(host: str, port: int) -> bytes | None:
    try:
        with socket.create_connection((host, port), timeout=TIMEOUT) as s:
            s.settimeout(TIMEOUT)
            data = b""
            while b"\n" not in data and len(data) < 256:
                chunk = s.recv(256)
                if not chunk:
                    break
                data += chunk
            return data
    except OSError:
        return None


class _Listener:
    """Temporary probe responder on an idle internal port."""

    def __init__(self, port: int):
        self.port = port
        self.sock = socket.socket()
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("0.0.0.0", port))
        self.sock.listen(8)
        self.sock.settimeout(0.5)
        self.stop = False
        self.thread = threading.Thread(target=self._serve, daemon=True)
        self.thread.start()

    def _serve(self):
        while not self.stop:
            try:
                c, _ = self.sock.accept()
            except OSError:
                continue
            try:
                c.sendall(PROBE + str(self.port).encode() + b"\n")
            finally:
                c.close()

    def close(self):
        # A socket blocked in accept() keeps the port bound until accept returns,
        # so wake it and wait; otherwise an immediate re-check can't bind.
        self.stop = True
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.thread.join(timeout=2)
        self.sock.close()


def _port_free(port: int) -> bool:
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("0.0.0.0", port))
            return True
        except OSError:
            return False


def check(usernames: list[str], overrides: dict[str, int] | None = None) -> dict[str, dict]:
    """Return {username: {status, message, external, internal, target?}} and persist the results."""
    if not _lock.acquire(blocking=False):
        raise ValueError(tr('다른 포트 점검이 진행 중입니다. 잠시 후 다시 시도하세요.'))
    listeners: list[_Listener] = []
    try:
        host = db.get_settings()["ssh_host"]
        rows = {u["username"]: u for u in db.q("SELECT username, ssh_port, ssh_public_port FROM users WHERE role='user'")}
        by_internal = {r["ssh_port"]: n for n, r in rows.items()}
        states = docker_mgr.all_states()
        keys = _known_keys()
        overrides = overrides or {}

        # Open probe listeners for every idle internal port, so a forward that
        # lands on another account's port is recognised too.
        for n, r in rows.items():
            if states.get(n, {}).get("status") != "running" and _port_free(r["ssh_port"]):
                try:
                    listeners.append(_Listener(r["ssh_port"]))
                except OSError:
                    pass
        probing = {l.port for l in listeners}

        def one(n: str) -> dict:
            r = rows[n]
            ext = overrides.get(n, r["ssh_public_port"])
            res = {"external": ext, "internal": r["ssh_port"], "checked_at": int(time.time())}
            if not ext:
                return {**res, "status": "unset", "message": tr('외부 포트 미지정')}
            banner = _read_banner(host, ext)
            if banner is None or banner == b"":
                return {**res, "status": "unreachable", "message": tr('응답 없음 — 게이트웨이 포워딩이 없거나 대상이 꺼져 있음')}
            if banner.startswith(PROBE):
                got = int(banner[len(PROBE):].strip() or 0)
                if got == r["ssh_port"]:
                    return {**res, "status": "ok", "message": tr('정상 (내부 포트로 연결됨)')}
                other = by_internal.get(got)
                return {**res, "status": "mismatch", "target": other,
                        "message": tr('다른 포트로 연결됨: {0}', got) + (f" ({other})" if other else "")}
            if banner.startswith(b"SSH-"):
                key = _keyscan(host, ext)
                owner = keys.get(key) if key else None
                if owner == n:
                    return {**res, "status": "ok", "message": tr('정상 (이 계정의 SSH 응답 확인)')}
                if owner == "__host__":
                    return {**res, "status": "mismatch", "target": "host",
                            "message": tr('서버 자체 SSH(22번)로 연결됨 — 학생이 서버 본체에 접속하게 됨')}
                if owner:
                    return {**res, "status": "mismatch", "target": owner, "message": tr('다른 계정({0})의 SSH로 연결됨', owner)}
                return {**res, "status": "mismatch", "target": "other", "message": tr('다른 서버의 SSH로 연결됨 (이 서버의 호스트 키와 다름)')}
            return {**res, "status": "unknown", "message": tr('SSH 가 아닌 다른 서비스가 응답함')}

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = dict(zip(usernames, pool.map(one, usernames)))
        for n, res in results.items():
            if res["internal"] not in probing and states.get(n, {}).get("status") != "running" and res["status"] == "unreachable":
                res["message"] = tr('내부 포트가 다른 프로그램에 사용 중이라 점검할 수 없음')
                res["status"] = "unknown"
        saved = db.kv_get("port_check", {})
        saved.update(results)
        db.kv_set("port_check", saved)
        return results
    finally:
        for l in listeners:
            l.close()
        _lock.release()


def last_results() -> dict:
    return db.kv_get("port_check", {})
