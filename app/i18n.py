"""UI language: Korean source text is the key, other languages are dictionaries.

The language is a console setting (설정 › 언어, settings key "lang"); the first value comes from
RWS_LANG (default "ko"). The same dictionary file serves the browser (static/i18n/<lang>.json,
loaded through /i18n/<lang>.js) and the server (error messages, setup checks, labels).
Untranslated keys fall back to Korean. `scripts/i18n-check.py` lists keys without a translation.
"""
import json

from . import config, db

LANGS = {"ko": "한국어", "en": "English"}
DICT_DIR = config.STATIC_DIR / "i18n"
_cache: dict[str, tuple[float, dict]] = {}


def lang() -> str:
    try:
        v = db.get_settings().get("lang") or config.DEFAULT_LANG
    except Exception:   # before the database exists
        v = config.DEFAULT_LANG
    return v if v in LANGS else "ko"


def dictionary(code: str) -> dict:
    """Translations for a language (empty for Korean); reloaded when the file changes."""
    if code == "ko":
        return {}
    p = DICT_DIR / f"{code}.json"
    try:
        m = p.stat().st_mtime
    except FileNotFoundError:
        return {}
    hit = _cache.get(code)
    if not hit or hit[0] != m:
        hit = (m, json.loads(p.read_text(encoding="utf-8")))
        _cache[code] = hit
    return hit[1]


def dict_version(code: str) -> int:
    p = DICT_DIR / f"{code}.json"
    return int(p.stat().st_mtime) if p.exists() else 0


def tr(key: str, *args) -> str:
    """Translate Korean source text; {0}, {1:.1f} … are filled with args (str.format)."""
    s = dictionary(lang()).get(key, key)
    return s.format(*args) if args else s


def tr_tree(obj):
    """Translate every string in a JSON-like structure that is a dictionary key (module-level labels)."""
    d = dictionary(lang())
    if not d:
        return obj
    if isinstance(obj, str):
        return d.get(obj, obj)
    if isinstance(obj, list):
        return [tr_tree(v) for v in obj]
    if isinstance(obj, tuple):
        return tuple(tr_tree(v) for v in obj)
    if isinstance(obj, dict):
        return {k: tr_tree(v) for k, v in obj.items()}
    return obj


_MARK = "{{t:"


def apply_page(html: str) -> str:
    """Replace {{t:...}} markers in a static page (markers may contain {{BRAND}} etc.), and fill
    {{LANG}}, {{TZ}} and {{I18N_SCRIPTS}}."""
    code = lang()
    d = dictionary(code)
    out, i = [], 0
    while True:
        j = html.find(_MARK, i)
        if j < 0:
            out.append(html[i:]); break
        out.append(html[i:j])
        k, depth = j + len(_MARK), 1
        while depth:
            if html.startswith("{{", k):
                depth += 1; k += 2
            elif html.startswith("}}", k):
                depth -= 1; k += 2
            else:
                k += 1
        key = html[j + len(_MARK):k - 2]
        out.append(d.get(key, key))
        i = k
    html = "".join(out)
    scripts = '<script src="/static/js/i18n.js"></script>'
    if code != "ko":
        scripts = f'<script src="/i18n/{code}.js?v={dict_version(code)}"></script>' + scripts
    return (html.replace("{{LANG}}", code).replace("{{TZ}}", config.TZ)
            .replace("{{I18N_SCRIPTS}}", scripts))


def js_bundle(code: str) -> str:
    return "window.I18N=" + json.dumps(dictionary(code), ensure_ascii=False, separators=(",", ":")) + ";\n"

