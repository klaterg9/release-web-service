"""Static configuration for the GWS control plane.

Every value an installation may need to change is read from the environment (GWS_*).
Values can also be put in a `.env` file at the project root (or the file named by
GWS_ENV_FILE); variables already set in the environment win. See `.env.example`.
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


_load_env_file(Path(os.environ.get("GWS_ENV_FILE", BASE_DIR / ".env")))


def _env_int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))

STATIC_DIR = BASE_DIR / "static"

DATA_MOUNT = Path(os.environ.get("GWS_DATA_MOUNT", "/srv/gws-data"))
APP_DATA = DATA_MOUNT / "app"
DB_PATH = APP_DATA / "gws.db"
HOMES_DIR = DATA_MOUNT / "homes"
HOSTKEYS_DIR = DATA_MOUNT / "hostkeys"

NGINX_PROXY_CONF = Path(os.environ.get("GWS_NGINX_PROXY_CONF", "/etc/nginx/gws/proxies.conf"))
NGINX_PROXY_LOG = Path(os.environ.get("GWS_NGINX_PROXY_LOG", "/var/log/nginx/gws_proxy.log"))

TZ = os.environ.get("GWS_TZ", "Asia/Seoul")   # time zone inside workspaces (also a build arg of the images)

# Site name shown in the portal, page titles and student guides (admins can change it in the console).
BRAND = os.environ.get("GWS_BRAND", "RWS").strip() or "RWS"

# Public hostname of the portal (no scheme). Used for links, SSH host and the Host header check.
SITE_DOMAIN = os.environ.get("GWS_DOMAIN", "localhost")
LISTEN_PORT = _env_int("GWS_PORT", 8100)   # control plane (uvicorn) port on 127.0.0.1
# Secure session cookie: "auto" (default) = only when the request came in over https,
# "1" = always (portal behind https only), "0" = never (plain-http lab network).
COOKIE_MODE = os.environ.get("GWS_COOKIE_SECURE", "auto").strip().lower()
if COOKIE_MODE not in ("auto", "1", "0"):
    raise ValueError("GWS_COOKIE_SECURE must be auto, 1 or 0")
COOKIE_NAME_SECURE, COOKIE_NAME_PLAIN = "__Host-gws_session", "gws_session"
SESSION_TTL_HOURS = 12

USER_COUNT = _env_int("GWS_USER_COUNT", 19)   # accounts user00 .. user{USER_COUNT-1}
if not 1 <= USER_COUNT <= 100:
    raise ValueError("GWS_USER_COUNT must be between 1 and 100 (usernames are userNN)")
USERNAMES = [f"user{i:02d}" for i in range(USER_COUNT)]
# Initial value of the student default password; admins change it in the console (auth.default_password()).
DEFAULT_USER_PASSWORD = os.environ.get("GWS_DEFAULT_PASSWORD", "change-me")
INSECURE_DEFAULT_PASSWORDS = {"change-me", "password", "123456", "1234"}
MAX_EXTRA_PROXIES = 3

APP_VERSION = "1.1.0"   # bump on each platform release; auto-registered for version comparison
# Notes stored with the auto-registered release (analytics.ensure_app_release); update with APP_VERSION.
APP_RELEASE_NOTES = "계정 비활성화·활성화, 활성 계정 메모리 일괄 분배, 워크스페이스 이미지 목록에서 기본 이미지 지정"

# Built-in workspace images (built from workspace/Dockerfile), seeded into the images table.
# Admins add more in the console (app/images.py); users.image holds the key.
BUILTIN_IMAGES = {
    "codex": {"ref": "gws-workspace:codex", "label": "Codex 실습 (Codex CLI 포함)", "tool": "codex"},
    "basic": {"ref": "gws-workspace:basic", "label": "기본 (Claude Code 실습용)", "tool": "claude"},
}
IMAGE_UPLOAD_MAX_MB = _env_int("GWS_IMAGE_UPLOAD_MAX_MB", 8192)   # docker save archives from the console
NETWORK = os.environ.get("GWS_NETWORK", "gws-net")
BRIDGE_IFACE = os.environ.get("GWS_BRIDGE_IFACE", "gws-br0")
NETWORK_MTU = os.environ.get("GWS_NETWORK_MTU", "1400")   # below the host NIC MTU; 1400 is safe on most clouds
SUBNET = os.environ.get("GWS_SUBNET", "172.30.0.0/24")
_SUBNET_NET = ipaddress.ip_network(SUBNET)
GATEWAY = os.environ.get("GWS_GATEWAY", str(_SUBNET_NET[1]))
if _SUBNET_NET.num_addresses < 10 + USER_COUNT + 1:
    raise ValueError(f"GWS_SUBNET {SUBNET} is too small for {USER_COUNT} accounts")
CONTAINER_PREFIX = "gws-"
UID_BASE = _env_int("GWS_UID_BASE", 2000)
QUOTA_PROJECT_BASE = _env_int("GWS_QUOTA_PROJECT_BASE", 1000)

HOST_RESERVE_MB = _env_int("GWS_HOST_RESERVE_MB", 1536)  # RAM kept for the host (OS, docker, nginx, control plane)


def host_mem_mb() -> int:
    with open("/proc/meminfo") as f:
        for line in f:
            if line.startswith("MemTotal:"):
                return int(line.split()[1]) // 1024
    return 8192


def mem_capacity_mb() -> int:
    """RAM that can be promised to workspaces without overcommitting the host."""
    return max(0, host_mem_mb() - HOST_RESERVE_MB)


def fair_mem_mb(accounts: int | None = None) -> int:
    """Largest 64MB-aligned limit that lets `accounts` (default USER_COUNT) workspaces fit at once."""
    return max(128, mem_capacity_mb() // max(1, accounts or USER_COUNT) // 64 * 64)


def mem_max_mb() -> int:
    """Upper bound for one account's memory limit (a few accounts may take most of the host)."""
    return max(8192, mem_capacity_mb() // 64 * 64)


# Defaults; admins can change these in the settings page.
DEFAULT_SETTINGS = {
    "ssh_host": os.environ.get("GWS_SSH_HOST", SITE_DOMAIN),
    "site_url": os.environ.get("GWS_SITE_URL", f"https://{SITE_DOMAIN}"),
    "default_home_quota_mb": 1024,
    "default_rootfs_mb": 512,
    "default_mem_mb": fair_mem_mb(),
    "default_cpus": 1.0,
    "default_proxy_port": _env_int("GWS_DEFAULT_PROXY_PORT", 3000),
    "default_image": "codex",
    "ssh_port_start": _env_int("GWS_SSH_PORT_START", 50000),   # user00; userNN gets start + NN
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
