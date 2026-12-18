"""Static configuration for the RWS control plane.

Every value an installation may need to change is read from the environment (RWS_*).
Values can also be put in a `.env` file at the project root (or the file named by
RWS_ENV_FILE); variables already set in the environment win. See `.env.example`.
"""
import ipaddress
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_env_file(path: Path) -> None:
    """Minimal KEY=VALUE reader (no shell expansion); existing env vars take precedence."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key, val = key.strip().removeprefix("export ").strip(), val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in "'\"":
            val = val[1:-1]
        os.environ.setdefault(key, val)


_load_env_file(Path(os.environ.get("RWS_ENV_FILE") or os.environ.get("GWS_ENV_FILE") or BASE_DIR / ".env"))
# Installations from before the RWS rename used GWS_* names; they still count when RWS_* is unset.
for _k, _v in list(os.environ.items()):
    if _k.startswith("GWS_"):
        os.environ.setdefault("RWS_" + _k[4:], _v)


def _env_int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))

STATIC_DIR = BASE_DIR / "static"

DATA_MOUNT = Path(os.environ.get("RWS_DATA_MOUNT", "/srv/rws-data"))
APP_DATA = DATA_MOUNT / "app"
DB_PATH = APP_DATA / "rws.db"
HOMES_DIR = DATA_MOUNT / "homes"
HOSTKEYS_DIR = DATA_MOUNT / "hostkeys"

NGINX_PROXY_CONF = Path(os.environ.get("RWS_NGINX_PROXY_CONF", "/etc/nginx/rws/proxies.conf"))
SSH_AUTH_LOG = Path(os.environ.get("RWS_SSH_AUTH_LOG", "/var/log/rws/ssh-auth.log"))   # read by fail2ban jail rws-ssh
NGINX_PROXY_LOG = Path(os.environ.get("RWS_NGINX_PROXY_LOG", "/var/log/nginx/rws_proxy.log"))

TZ = os.environ.get("RWS_TZ", "Asia/Seoul")   # time zone inside workspaces (also a build arg of the images)


def tz_offset() -> int:
    """Current UTC offset of RWS_TZ in seconds; daily statistics are cut at its midnight."""
    try:
        from datetime import datetime
        from zoneinfo import ZoneInfo
        return int(datetime.now(ZoneInfo(TZ)).utcoffset().total_seconds())
    except Exception:
        return 0

# Site name shown in the portal, page titles and student guides (admins can change it in the console).
BRAND = os.environ.get("RWS_BRAND", "RWS").strip() or "RWS"
# UI language for a new installation (ko / en); changed later in 관리 콘솔 › 설정 › 언어.
DEFAULT_LANG = os.environ.get("RWS_LANG", "ko").strip().lower() or "ko"

# Public hostname of the portal (no scheme). Used for links, SSH host and the Host header check.
SITE_DOMAIN = os.environ.get("RWS_DOMAIN", "localhost")
LISTEN_PORT = _env_int("RWS_PORT", 8100)   # control plane (uvicorn) port on 127.0.0.1
# Secure session cookie: "auto" (default) = only when the request came in over https,
# "1" = always (portal behind https only), "0" = never (plain-http lab network).
COOKIE_MODE = os.environ.get("RWS_COOKIE_SECURE", "auto").strip().lower()
if COOKIE_MODE not in ("auto", "1", "0"):
    raise ValueError("RWS_COOKIE_SECURE must be auto, 1 or 0")
COOKIE_NAME_SECURE, COOKIE_NAME_PLAIN = "__Host-rws_session", "rws_session"
SESSION_TTL_HOURS = 12

USER_COUNT = _env_int("RWS_USER_COUNT", 19)   # accounts user00 .. user{USER_COUNT-1}
if not 1 <= USER_COUNT <= 100:
    raise ValueError("RWS_USER_COUNT must be between 1 and 100 (usernames are userNN)")
USERNAMES = [f"user{i:02d}" for i in range(USER_COUNT)]
# Initial value of the student default password; admins change it in the console (auth.default_password()).
DEFAULT_USER_PASSWORD = os.environ.get("RWS_DEFAULT_PASSWORD", "change-me")
INSECURE_DEFAULT_PASSWORDS = {"change-me", "password", "123456", "1234"}
MAX_EXTRA_PROXIES = 3

APP_VERSION = "1.1.0"   # bump on each platform release; auto-registered for version comparison
# Notes stored with the auto-registered release (analytics.ensure_app_release); update with APP_VERSION.
APP_RELEASE_NOTES = "계정 비활성화·활성화, 활성 계정 메모리 일괄 분배, 워크스페이스 이미지 목록에서 기본 이미지 지정"

# Built-in workspace images (built from workspace/Dockerfile), seeded into the images table.
# Admins add more in the console (app/images.py); users.image holds the key.
BUILTIN_IMAGES = {
    "codex": {"ref": "rws-workspace:codex", "label": "Codex 실습 (Codex CLI 포함)", "tool": "codex"},
    "basic": {"ref": "rws-workspace:basic", "label": "기본 (Claude Code 실습용)", "tool": "claude"},
}
IMAGE_UPLOAD_MAX_MB = _env_int("RWS_IMAGE_UPLOAD_MAX_MB", 8192)   # docker save archives from the console
NETWORK = os.environ.get("RWS_NETWORK", "rws-net")
BRIDGE_IFACE = os.environ.get("RWS_BRIDGE_IFACE", "rws-br0")
NETWORK_MTU = os.environ.get("RWS_NETWORK_MTU", "1400")   # below the host NIC MTU; 1400 is safe on most clouds
SUBNET = os.environ.get("RWS_SUBNET", "172.30.0.0/24")
_SUBNET_NET = ipaddress.ip_network(SUBNET)
GATEWAY = os.environ.get("RWS_GATEWAY", str(_SUBNET_NET[1]))
if _SUBNET_NET.num_addresses < 10 + USER_COUNT + 1:
    raise ValueError(f"RWS_SUBNET {SUBNET} is too small for {USER_COUNT} accounts")
CONTAINER_PREFIX = "rws-"
# Capabilities workspaces run without. NET_RAW: no raw sockets, so no ARP/IP spoofing of other
# students on the shared bridge (ping still works through ICMP datagram sockets).
WORKSPACE_CAP_DROP = ["NET_RAW"]
UID_BASE = _env_int("RWS_UID_BASE", 2000)
QUOTA_PROJECT_BASE = _env_int("RWS_QUOTA_PROJECT_BASE", 1000)

HOST_RESERVE_MB = _env_int("RWS_HOST_RESERVE_MB", 1536)  # RAM kept for the host (OS, docker, nginx, control plane)


# Admin overrides from the settings page (pushed in by main via apply_mem_settings).
# host_mem_mb 0 = use what the kernel reports. Useful when the hypervisor balloons memory
# away so MemTotal is lower than what the VM was actually given.
_mem_overrides = {"host_mem_mb": 0, "host_reserve_mb": HOST_RESERVE_MB}


def apply_mem_settings(settings: dict):
    _mem_overrides["host_mem_mb"] = max(0, int(settings.get("host_mem_mb") or 0))
    _mem_overrides["host_reserve_mb"] = max(0, int(settings.get("host_reserve_mb", HOST_RESERVE_MB)))


def detected_host_mem_mb() -> int:
    with open("/proc/meminfo") as f:
        for line in f:
            if line.startswith("MemTotal:"):
                return int(line.split()[1]) // 1024
    return 8192


def host_mem_mb() -> int:
    return _mem_overrides["host_mem_mb"] or detected_host_mem_mb()


def host_reserve_mb() -> int:
    return _mem_overrides["host_reserve_mb"]


def mem_capacity_mb() -> int:
    """RAM that can be promised to workspaces without overcommitting the host."""
    return max(0, host_mem_mb() - host_reserve_mb())


def fair_mem_mb(accounts: int | None = None) -> int:
    """Largest 64MB-aligned limit that lets `accounts` (default USER_COUNT) workspaces fit at once."""
    return max(128, mem_capacity_mb() // max(1, accounts or USER_COUNT) // 64 * 64)


def mem_max_mb() -> int:
    """Upper bound for one account's memory limit (a few accounts may take most of the host)."""
    return max(8192, mem_capacity_mb() // 64 * 64)


# Defaults; admins can change these in the settings page.
DEFAULT_SETTINGS = {
    "lang": DEFAULT_LANG,
    "ssh_host": os.environ.get("RWS_SSH_HOST", SITE_DOMAIN),
    "site_url": os.environ.get("RWS_SITE_URL", f"https://{SITE_DOMAIN}"),
    "default_home_quota_mb": 1024,
    "default_rootfs_mb": 512,
    "default_mem_mb": fair_mem_mb(),
    "default_cpus": 1.0,
    "host_mem_mb": 0,                   # 0 = auto (kernel MemTotal)
    "host_reserve_mb": HOST_RESERVE_MB,
    "mem_burst_mb": _env_int("RWS_MEM_BURST_MB", 512),  # swap a workspace may use past its RAM limit (0 = killed at the limit)
    "default_proxy_port": _env_int("RWS_DEFAULT_PROXY_PORT", 3000),
    "default_image": "codex",
    "ssh_port_start": _env_int("RWS_SSH_PORT_START", 50000),   # user00; userNN gets start + NN
    "notice": "",
    "brand_name": BRAND,
    "logo_file": "",        # file under APP_DATA/brand, set by uploading a logo in the console
}

COLLECT_INTERVAL = 30          # seconds between metric samples
RAW_RETENTION_DAYS = 14        # raw samples; hourly rollups are kept forever


def user_index(username: str) -> int:
    return int(username[4:])


def container_name(username: str) -> str:
    return CONTAINER_PREFIX + username


def container_ip(username: str) -> str:
    return str(_SUBNET_NET[10 + user_index(username)])
