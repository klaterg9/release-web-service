#!/usr/bin/env python3
"""List UI text that has no translation yet.

Korean source text is the translation key. Keys are collected from
  - tx('...') calls in static/js/*.js and inline scripts of static/*.html
  - {{t:...}} markers in static/*.html
  - tr('...') calls and translated label tables (tr_tree) in app/*.py
and compared with static/i18n/<lang>.json.

  scripts/i18n-check.py            # missing / unused keys for every language
  scripts/i18n-check.py --json     # missing keys as a JSON object to fill in ({"key": ""})
Exit status 1 when a key is missing.
"""
import ast
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HANGUL = re.compile(r"[\uac00-\ud7a3]")
JS_CALL = re.compile(r"""\btx\(\s*'((?:[^'\\]|\\.)*)'""")
MARK = "{{t:"
# Module-level tables whose strings are translated when they are sent (i18n.tr_tree).
TABLES = {"analytics.py": ["KPIS"], "fail2ban.py": ["JAILS"], "config.py": ["BUILTIN_IMAGES"],
          "main.py": ["DISABLED_MSG"], "setup.py": ["DOC"]}


def js_unescape(s: str) -> str:
    return re.sub(r"\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)", lambda m: (
        chr(int(m[1][1:], 16)) if m[1][0] in "ux" and len(m[1]) > 1 else
        {"n": "\n", "t": "\t"}.get(m[1], m[1])), s)


def html_marks(html: str):
    i = 0
    while (j := html.find(MARK, i)) >= 0:
        k, depth = j + len(MARK), 1
        while depth:
            if html.startswith("{{", k):
                depth += 1; k += 2
            elif html.startswith("}}", k):
                depth -= 1; k += 2
            else:
                k += 1
        yield html[j + len(MARK):k - 2]
        i = k


def strings(node):
    for n in ast.walk(node):
        if isinstance(n, ast.Constant) and isinstance(n.value, str) and (HANGUL.search(n.value) or n.value.endswith(".ko.md")):
            yield n.value


def collect() -> dict[str, set]:
    keys: dict[str, set] = {}
    add = lambda k, where: keys.setdefault(k, set()).add(where)
    for f in sorted((ROOT / "static").glob("*.html")) + sorted((ROOT / "static/js").glob("*.js")):
        src = f.read_text(encoding="utf-8")
        for m in JS_CALL.finditer(src):
            add(js_unescape(m[1]), f.name)
        if f.suffix == ".html":
            for k in html_marks(src):
                add(k, f.name)
    for f in sorted((ROOT / "app").glob("*.py")):
        tree = ast.parse(f.read_text(encoding="utf-8"))
        for n in ast.walk(tree):
            if isinstance(n, ast.Call) and getattr(n.func, "id", None) == "tr" and n.args \
                    and isinstance(n.args[0], ast.Constant):
                add(n.args[0].value, f.name)
        for stmt in tree.body:
            if isinstance(stmt, ast.Assign) and any(getattr(t, "id", None) in TABLES.get(f.name, [])
                                                    for t in stmt.targets):
                for s in strings(stmt.value):
                    add(s, f.name)
    return keys


def main():
    keys = collect()
    rc = 0
    for p in sorted((ROOT / "static/i18n").glob("*.json")):
        d = json.loads(p.read_text(encoding="utf-8"))
        missing = sorted(k for k in keys if not d.get(k))
        unused = sorted(k for k in d if k not in keys)
        if "--json" in sys.argv:
            print(json.dumps({k: "" for k in missing}, ensure_ascii=False, indent=1))
            continue
        print(f"{p.name}: {len(keys)} keys, {len(missing)} missing, {len(unused)} unused")
        for k in missing:
            print(f"  missing  {k!r}  ({', '.join(sorted(keys[k]))})")
        for k in unused:
            print(f"  unused   {k!r}")
        rc |= bool(missing)
    sys.exit(rc)


if __name__ == "__main__":
    main()
