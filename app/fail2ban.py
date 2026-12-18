"""fail2ban control for the admin console: jail on/off, current bans, unban.

Jails (configured in /etc/fail2ban/jail.local):
  sshd            - the host's own sshd (port 22), reads /var/log/auth.log
  rws-ssh         - student workspace sshd, reads SSH_AUTH_LOG written by collector.py; bans in DOCKER-USER
  rws-ssh-invalid - same log, streak lines: 3 wrong login names in a row from one IP, any time apart
  rws-ssh-slow    - same log and filter as rws-ssh over a 1h window, for botnets that stay under the 10m limit
On/off state lives in TOGGLE_FILE (jail.d/*.local is read after jail.local), so it survives reboots.
Every jail starts OFF on a new install: behind an SSH gateway or NAT all students can share one source
IP, and banning it locks everyone out. The admin turns jails on after whitelisting such addresses.
"""
import ipaddress
import re
import shutil
import subprocess
import threading
from pathlib import Path

from . import config
from .i18n import tr, tr_tree

JAILS = {
    "sshd": {"label": "서버 본체 SSH", "desc": "관리자용 22번 포트. /var/log/auth.log 의 인증 실패를 셉니다."},
    "rws-ssh": {"label": "학생 컨테이너 SSH", "desc": "학생 SSH 포트(게이트웨이 → 컨테이너 22번). 컨테이너 sshd 의 인증 실패를 셉니다."},
    "rws-ssh-invalid": {"label": "학생 SSH · 없는 계정", "desc": "학생 ID 가 아닌 이름(root, ubuntu 등)으로 연속 3번 실패하면 시간과 무관하게 차단합니다. 로그인에 성공하면 초기화됩니다.",
                        "rule": "없는 계정으로 연속 3번 실패 (시간 무관)"},
    "rws-ssh-slow": {"label": "학생 SSH · 느린 공격", "desc": "1시간 안의 실패를 셉니다. 10분 기준을 피해 천천히 시도하는 봇을 잡습니다."},
}
TOGGLE_FILE = Path("/etc/fail2ban/jail.d/zz-rws.local")
_lock = threading.Lock()
_log_lock = threading.Lock()


class Fail2banError(ValueError):
    pass


def _client(*args, check=True) -> str:
    r = subprocess.run(["fail2ban-client", *args], capture_output=True, text=True, timeout=30)
    if check and r.returncode != 0:
        raise Fail2banError(tr('fail2ban-client {0} 실패: {1}', ' '.join(args), (r.stderr or r.stdout).strip()[:300]))
    return r.stdout


def installed() -> bool:
    return shutil.which("fail2ban-client") is not None


def service_active() -> bool:
    r = subprocess.run(["systemctl", "is-active", "fail2ban"], capture_output=True, text=True, timeout=10)
    return r.stdout.strip() == "active"


def _read_toggles() -> dict[str, bool]:
    out = {j: False for j in JAILS}   # off until the admin turns a jail on
    try:
        text = TOGGLE_FILE.read_text()
    except FileNotFoundError:
        return out
    jail = None
    for line in text.splitlines():
        line = line.strip()
        if m := re.fullmatch(r"\[([\w-]+)\]", line):
            jail = m.group(1)
        elif jail in out and (m := re.fullmatch(r"enabled\s*=\s*(\w+)", line)):
            out[jail] = m.group(1).lower() in ("true", "yes", "1", "on")
    return out


def _write_toggles(toggles: dict[str, bool]):
    """TOGGLE_FILE = [DEFAULT] ignoreip (whitelist) + per-jail enabled. Read after jail.local."""
    ignore = " ".join(ALWAYS_IGNORE + [e["ip"] for e in get_whitelist()])
    body = (tr('# 관리 콘솔(보안 › 접속 차단)에서 바꾸는 값. RWS 가 다시 쓰므로 손으로 고치지 않는다.\n\n[DEFAULT]\nignoreip = {0}\n', ignore))
    for j in JAILS:
        body += f"\n[{j}]\nenabled = {'true' if toggles.get(j, False) else 'false'}\n"
    try:
        if TOGGLE_FILE.read_text() == body:
            return False
    except FileNotFoundError:
        pass
    tmp = TOGGLE_FILE.with_suffix(".tmp")
    tmp.write_text(body)
    tmp.replace(TOGGLE_FILE)
    return True


def _apply_config(force_reload=False):
    if (_write_toggles(_read_toggles()) or force_reload) and service_active():
        _client("reload")


def sync():
    """Control-plane start: push the stored whitelist/toggles to fail2ban and rebuild the blacklist chain."""
    if installed() and TOGGLE_FILE.parent.is_dir():
        with _lock:
            _apply_config()
    apply_blacklist()


# ---- whitelist (fail2ban ignoreip) ----------------------------------------

ALWAYS_IGNORE = ["127.0.0.1/8", "::1"]
DEFAULT_WHITELIST: list[dict] = []   # site-specific (school Wi-Fi, SSH gateway): added in the console


def _net(value: str) -> str:
    try:
        return str(ipaddress.ip_network(value.strip(), strict=False)).removesuffix("/32").removesuffix("/128")
    except ValueError:
        raise Fail2banError(tr('올바른 IP 주소나 대역(CIDR)이 아닙니다: {0}', value))


def _overlaps(a: str, b: str) -> bool:
    na, nb = ipaddress.ip_network(a, strict=False), ipaddress.ip_network(b, strict=False)
    return na.version == nb.version and na.overlaps(nb)


def get_whitelist() -> list[dict]:
    from . import db
    wl = db.kv_get("fail2ban_whitelist")
    if wl is None:
        wl = DEFAULT_WHITELIST
        db.kv_set("fail2ban_whitelist", wl)
    return wl


def add_whitelist(ip: str, note: str = "") -> str:
    from . import db
    ip = _net(ip)
    if hit := next((b["ip"] for b in get_blacklist() if _overlaps(b["ip"], ip)), None):
        raise Fail2banError(tr('블랙리스트에 있는 {0} 와 겹칩니다. 블랙리스트에서 먼저 빼세요.', hit))
    with _lock:
        wl = [e for e in get_whitelist() if e["ip"] != ip] + [{"ip": ip, "note": note.strip()[:80]}]
        db.kv_set("fail2ban_whitelist", wl)
        _apply_config()
        for j in _running_jails() & set(JAILS):   # a whitelisted address must not stay banned
            for b in _bans(j):
                if _overlaps(b["ip"], ip):
                    _client("set", j, "unbanip", b["ip"], check=False)
    return ip


def remove_whitelist(ip: str) -> str:
    from . import db
    ip = _net(ip)
    with _lock:
        wl = get_whitelist()
        if not any(e["ip"] == ip for e in wl):
            raise Fail2banError(tr('화이트리스트에 없는 주소입니다.'))
        db.kv_set("fail2ban_whitelist", [e for e in wl if e["ip"] != ip])
        _apply_config()
    return ip


# ---- blacklist (permanent block, own iptables chain) ----------------------
# SSH only: web traffic reaches nginx through the gateway's HTTP proxy, so its TCP source is the gateway.

BLOCK_CHAIN = "RWS-BLOCK"
_BLOCK_HOOKS = [("INPUT", ["-p", "tcp", "--dport", "22"]), ("DOCKER-USER", ["-p", "tcp", "--dport", "22"])]


def get_blacklist() -> list[dict]:
    from . import db
    return db.kv_get("fail2ban_blacklist", [])


def _ipt(*args):
    return subprocess.run(["iptables", "-w", *args], capture_output=True, text=True, timeout=30)


def apply_blacklist():
    """Rebuild RWS-BLOCK from the stored list and make sure INPUT/DOCKER-USER jump to it."""
    with _lock:
        _ipt("-N", BLOCK_CHAIN)
        _ipt("-F", BLOCK_CHAIN)
        for e in get_blacklist():
            if ipaddress.ip_network(e["ip"], strict=False).version == 4:
                _ipt("-A", BLOCK_CHAIN, "-s", e["ip"], "-j", "DROP")
        for chain, match in _BLOCK_HOOKS:
            if _ipt("-C", chain, *match, "-j", BLOCK_CHAIN).returncode != 0:
                _ipt("-I", chain, "1", *match, "-j", BLOCK_CHAIN)


def add_blacklist(ip: str, note: str = "") -> str:
    from . import db
    ip = _net(ip)
    if ipaddress.ip_network(ip, strict=False).version != 4:
        raise Fail2banError(tr('블랙리스트는 IPv4 주소만 지원합니다.'))
    if hit := next((w for w in ALWAYS_IGNORE + [e["ip"] for e in get_whitelist()] if _overlaps(w, ip)), None):
        raise Fail2banError(tr('화이트리스트에 있는 {0} 와 겹칩니다. 화이트리스트에서 먼저 빼세요.', hit))
    bl = [e for e in get_blacklist() if e["ip"] != ip] + [{"ip": ip, "note": note.strip()[:80], "added_at": int(__import__("time").time())}]
    db.kv_set("fail2ban_blacklist", bl)
    apply_blacklist()
    return ip


def remove_blacklist(ip: str) -> str:
    from . import db
    ip = _net(ip)
    bl = get_blacklist()
    if not any(e["ip"] == ip for e in bl):
        raise Fail2banError(tr('블랙리스트에 없는 주소입니다.'))
    db.kv_set("fail2ban_blacklist", [e for e in bl if e["ip"] != ip])
    apply_blacklist()
    return ip


def _running_jails() -> set[str]:
    out = _client("status", check=False)
    m = re.search(r"Jail list:\s*(.*)", out)
    return {j.strip() for j in m.group(1).split(",") if j.strip()} if m else set()


def _int(pattern, text):
    m = re.search(pattern, text)
    return int(m.group(1)) if m else 0


_BAN_LINE = re.compile(r"^(\S+)\s+(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) \+ (-?\d+) = (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)")


def _bans(jail: str) -> list[dict]:
    out = _client("get", jail, "banip", "--with-time", check=False)
    bans = []
    for line in out.splitlines():
        if m := _BAN_LINE.match(line.strip()):
            bans.append({"ip": m.group(1), "banned_at": m.group(2), "seconds": int(m.group(3)), "until": m.group(4)})
    if not bans:  # older output: plain space-separated list
        st = _client("status", jail, check=False)
        m = re.search(r"Banned IP list:\s*(.*)", st)
        bans = [{"ip": ip} for ip in (m.group(1).split() if m else [])]
    return bans


def _get(jail: str, key: str) -> str:
    return _client("get", jail, key, check=False).strip()


def _blacklist_hits() -> dict[str, int]:
    r = _ipt("-L", BLOCK_CHAIN, "-v", "-n", "-x")
    hits = {}
    for line in r.stdout.splitlines()[2:]:
        p = line.split()
        if len(p) >= 8 and p[2] == "DROP":
            hits[p[7].removesuffix("/32")] = int(p[0])
    return hits


def lists() -> dict:
    hits = _blacklist_hits()
    return {"always_ignore": ALWAYS_IGNORE, "whitelist": get_whitelist(),
            "blacklist": [{**e, "packets": hits.get(e["ip"], 0)} for e in get_blacklist()]}


def status() -> dict:
    if not installed():
        return {"installed": False, "active": False, "jails": [], "ignoreip": [], **lists()}
    active = service_active()
    toggles = _read_toggles()
    running = _running_jails() if active else set()
    jails, ignore = [], []
    for name, meta in JAILS.items():
        j = {"name": name, **tr_tree(meta), "enabled": toggles[name], "running": name in running}
        if j["running"]:
            st = _client("status", name, check=False)
            j.update(failed=_int(r"Currently failed:\s*(\d+)", st), total_failed=_int(r"Total failed:\s*(\d+)", st),
                     banned_count=_int(r"Currently banned:\s*(\d+)", st), total_banned=_int(r"Total banned:\s*(\d+)", st),
                     bans=_bans(name), maxretry=_get(name, "maxretry"), findtime=_get(name, "findtime"),
                     bantime=_get(name, "bantime"))
            if not ignore:
                ignore = [l.strip(" |`-") for l in _get(name, "ignoreip").splitlines()[1:] if l.strip(" |`-")]
        jails.append(j)
    return {"installed": True, "active": active, "jails": jails, "ignoreip": ignore, **lists()}


def set_enabled(jail: str, on: bool):
    if jail not in JAILS:
        raise Fail2banError(tr('알 수 없는 차단 규칙입니다.'))
    if not installed():
        raise Fail2banError(tr('fail2ban 이 설치되어 있지 않습니다.'))
    with _lock:
        toggles = _read_toggles()
        toggles[jail] = bool(on)
        _write_toggles(toggles)
        if service_active():
            _client("reload")
        else:
            subprocess.run(["systemctl", "start", "fail2ban"], capture_output=True, timeout=60)


def _valid_ip(ip: str) -> str:
    try:
        return str(ipaddress.ip_address(ip.strip()))
    except ValueError:
        raise Fail2banError(tr('올바른 IP 주소가 아닙니다.'))


def unban(jail: str, ip: str):
    if jail not in JAILS:
        raise Fail2banError(tr('알 수 없는 차단 규칙입니다.'))
    ip = _valid_ip(ip)
    _client("set", jail, "unbanip", ip)
    return ip


# ---- student SSH failures -> log file read by the rws-ssh jails ------------
# "failed" lines: one per failed attempt; rws-ssh / rws-ssh-slow count them per IP within findtime.
# "streak" lines: written once an IP has INVALID_STREAK failures in a row with a login name other than
# the container's own account (sshd AllowUsers makes those unwinnable, so it is a bot), however far
# apart they are. Only a successful login from that IP resets the run. rws-ssh-invalid bans on one.

INVALID_STREAK = 3
STREAK_KEY = "ssh_invalid_streak"      # kv: {ip: [run length, last seen epoch]}
STREAK_FORGET = 30 * 86400             # drop idle entries so the map stays bounded
_streaks: dict | None = None


def _streak_map() -> dict:
    global _streaks
    if _streaks is None:
        from . import db
        _streaks = db.kv_get(STREAK_KEY, {}) or {}
    return _streaks


def _write_auth_lines(text: str):
    path = config.SSH_AUTH_LOG
    try:
        with _log_lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a") as f:
                f.write(text)
    except OSError:
        pass


def log_ssh_failure(account: str, login: str, ip: str):
    import time
    stamp = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    login = re.sub(r"\s", "_", login or "-")[:64]
    text = f"{stamp} rws-ssh failed account={account} login={login} ip={ip}\n"
    if login != account:
        with _log_lock:
            s = _streak_map()
            run = s.get(ip, [0, 0])[0] + 1
            s[ip] = [run, int(time.time())]
        if run >= INVALID_STREAK:
            text += f"{stamp} rws-ssh streak={run} account={account} login={login} ip={ip}\n"
    _write_auth_lines(text)


def note_ssh_login(ip: str):
    """A successful login ends the IP's run of wrong login names."""
    with _log_lock:
        _streak_map().pop(ip, None)


def save_streaks():
    import time
    from . import db
    with _log_lock:
        s = _streak_map()
        cutoff = time.time() - STREAK_FORGET
        for ip in [ip for ip, (_, seen) in s.items() if seen < cutoff]:
            del s[ip]
        snapshot = dict(s)
    db.kv_set(STREAK_KEY, snapshot)
