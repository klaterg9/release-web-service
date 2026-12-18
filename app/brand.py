"""Site name and logo: defaults from the environment, overridable in the admin console.

The name defaults to RWS_BRAND (or "RWS"). An uploaded logo replaces the built-in mark in
the top bar and the favicon on every page; it is stored under APP_DATA/brand and served at
/brand/logo.
"""
import html as html_lib
import re

from . import config, db
from .i18n import tr

LOGO_DIR = config.APP_DATA / "brand"
LOGO_MAX_BYTES = 512 * 1024
LOGO_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg",
              "image/gif": "gif", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico"}
EXT_TYPES = {v: k for k, v in LOGO_TYPES.items()}
EXT_TYPES["ico"] = "image/x-icon"


def name() -> str:
    return (db.get_settings().get("brand_name") or config.BRAND).strip() or config.BRAND


def logo_file():
    """Path of the uploaded logo, or None when the built-in mark is used."""
    f = db.get_settings().get("logo_file")
    p = LOGO_DIR / f if f else None
    return p if p and p.is_file() else None


def logo_url():
    p = logo_file()
    return f"/brand/logo?v={p.stem.rsplit('-', 1)[-1]}" if p else ""


def _sniff(data: bytes, content_type: str) -> str:
    """Trust the bytes, not the header: return the extension the content really has."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"\x00\x00\x01\x00":
        return "ico"
    head = data[:2048].lstrip().lower()
    if content_type == "image/svg+xml" and (head.startswith(b"<svg") or head.startswith(b"<?xml")) and b"<svg" in head:
        return "svg"
    raise ValueError(tr('PNG, JPG, WebP, GIF, ICO, SVG 이미지만 올릴 수 있습니다.'))


def save_logo(data: bytes, content_type: str):
    if not data:
        raise ValueError(tr('빈 파일입니다.'))
    if len(data) > LOGO_MAX_BYTES:
        raise ValueError(tr('로고 파일은 {0}KB 이하여야 합니다.', LOGO_MAX_BYTES // 1024))
    ext = _sniff(data, (content_type or "").split(";")[0].strip().lower())
    LOGO_DIR.mkdir(parents=True, exist_ok=True)
    fname = f"logo-{db.now()}.{ext}"
    (LOGO_DIR / fname).write_bytes(data)
    old = logo_file()
    db.set_settings({"logo_file": fname})
    if old and old.name != fname:
        old.unlink(missing_ok=True)


def clear_logo():
    old = logo_file()
    db.set_settings({"logo_file": ""})
    if old:
        old.unlink(missing_ok=True)


_ICON_RE = re.compile(r'<link rel="icon" href="[^"]*">')
_MARK_RE = re.compile(r'<span class="brand-mark"( id="logo")?>(?:<svg.*?</svg>)?</span>', re.S)


def apply(page: str) -> str:
    """Fill {{BRAND}} and swap in the uploaded logo on a static HTML page."""
    n = html_lib.escape(name())
    url = logo_url()
    page = page.replace("{{BRAND}}", n)
    meta = f'<meta name="brand" content="{n}"><meta name="brand-logo" content="{url}">'
    page = page.replace("<head>", "<head>" + meta, 1)
    if url:
        page = _ICON_RE.sub(f'<link rel="icon" href="{url}">', page)
        page = _MARK_RE.sub(lambda m: f'<span class="brand-mark has-logo"{m[1] or ""}><img src="{url}" alt=""></span>', page)
    return page
