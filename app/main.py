"""RWS control plane: portal pages + JSON API."""
import csv
import html as html_lib
import io
import json
import logging
import re
import secrets
import socket
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

import segno
from fastapi import Body, Depends, FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import agentdoc, analytics, auth, brand, collector, config, db, docker_mgr, fail2ban, images, portcheck, proxy, setup
from . import i18n
from .i18n import tr

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("rws")

class RevalidatedStatic(StaticFiles):
    """Without Cache-Control browsers heuristically keep old JS/CSS after an update;
    no-cache makes them revalidate (cheap 304 via ETag) on every page load."""

    def file_response(self, *args, **kwargs):
        resp = super().file_response(*args, **kwargs)
        resp.headers["Cache-Control"] = "no-cache"
        return resp


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/static", RevalidatedStatic(directory=config.STATIC_DIR), name="static")

_bulk_pool = ThreadPoolExecutor(max_workers=4)
busy: dict[str, str] = {}          # username -> action in progress (for the console)
_busy_lock = threading.Lock()


@app.on_event("startup")
def _startup():
    db.init()
    config.APP_DATA.chmod(0o700)   # database (hashes, SSH passwords), logs, uploads: root only
    config.apply_mem_settings(db.get_settings())
    images.seed()
    images.cleanup_uploads()
    auth.seed_accounts()
    migrated = auth.backfill_ssh_passwords()
    try:
        docker_mgr.ensure_network()
        docker_mgr.ensure_firewall()
    except Exception:
        log.exception("docker/network setup failed")
    try:
        proxy.apply()
    except Exception:
        log.exception("initial proxy apply failed")
    try:
        fail2ban.sync()
    except Exception:
        log.exception("fail2ban sync failed")
    try:
        docker_mgr.harden_all()
    except Exception:
        log.exception("sshd hardening failed")
    threading.Thread(target=docker_mgr.apply_mem_all, daemon=True).start()   # RAM limit + swap burst (settings may have changed)
    for name in migrated:  # running workspaces still have the old shared password
        try:
            docker_mgr.set_password(name, db.q1("SELECT ssh_password FROM users WHERE username=?", (name,))["ssh_password"])
        except Exception:
            log.exception("could not apply new SSH password for %s", name)
    if migrated:
        db.log_event("system.ssh_password_migration", actor="system", count=len(migrated))
    try:
        docker_mgr.watch_starts()
        docker_mgr.autostart_recent()
    except Exception:
        log.exception("app autostart setup failed")
    collector.start()
    agentdoc.sync_async()  # refresh briefs in running workspaces after upgrades
    db.log_event("system.start", actor="system", version=config.APP_VERSION)
    analytics.ensure_app_release()


@app.exception_handler(docker_mgr.InstanceError)
@app.exception_handler(ValueError)
async def _bad_request(_req, exc):
    return JSONResponse({"detail": str(exc)}, status_code=400)


# ---- session helpers ------------------------------------------------------

def client_ip(req: Request) -> str:
    return req.headers.get("x-real-ip") or (req.client.host if req.client else "")


def secure_request(req: Request) -> bool:
    """Whether cookies for this request get the Secure flag (see RWS_COOKIE_SECURE)."""
    if config.COOKIE_MODE in ("1", "0"):
        return config.COOKIE_MODE == "1"
    return req.url.scheme == "https"   # uvicorn --proxy-headers: X-Forwarded-Proto from nginx


def session_token(req: Request):
    return req.cookies.get(config.COOKIE_NAME_SECURE) or req.cookies.get(config.COOKIE_NAME_PLAIN)


def session_of(req: Request):
    return auth.get_session(session_token(req))


def api_session(req: Request):
    s = session_of(req)
    if not s:
        raise HTTPException(401, tr('로그인이 필요합니다.'))
    # Student deployments share this origin, so every API call must carry the
    # per-session token that is only ever delivered inside top-level page loads.
    if req.headers.get("x-csrf-token") != s["csrf"]:
        raise HTTPException(403, tr('잘못된 요청입니다. 페이지를 새로고침하세요.'))
    return s


def require_user(s=Depends(api_session)):
    if s["role"] != "user":
        raise HTTPException(403, tr('학생 계정 전용 기능입니다.'))
    if s["disabled"]:
        raise HTTPException(403, tr(DISABLED_MSG))
    if s["must_change"]:
        raise HTTPException(403, tr('로그인 비밀번호를 먼저 변경해야 합니다.'))
    return s


DISABLED_MSG = "비활성화된 계정입니다. 관리자에게 문의하세요."


def active_count() -> int:
    """Student accounts that are not disabled (the memory budget is shared among these)."""
    return db.q1("SELECT COUNT(*) n FROM users WHERE role='user' AND disabled=0")["n"]


def allocated_mem_mb() -> int:
    return db.q1("SELECT SUM(mem_mb) n FROM users WHERE role='user' AND disabled=0")["n"] or 0


def fair_mem_mb() -> int:
    return config.fair_mem_mb(active_count())


def require_admin(s=Depends(api_session)):
    if s["role"] != "admin":
        raise HTTPException(403, tr('관리자 권한이 필요합니다.'))
    if s["must_change"]:
        raise HTTPException(403, tr('비밀번호를 먼저 변경해야 합니다.'))
    return s


def require_approved(s=Depends(require_user)):
    if not s["approved"]:
        raise HTTPException(403, tr('관리자 승인 후 사용할 수 있습니다.'))
    return s


# ---- pages ----------------------------------------------------------------

PAGE_HEADERS = {
    "Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
}


def render_page(req: Request, name: str, s=None) -> Response:
    mode, dest = req.headers.get("sec-fetch-mode"), req.headers.get("sec-fetch-dest")
    if (mode and mode != "navigate") or (dest and dest != "document"):
        return Response("Forbidden", status_code=403)
    html = i18n.apply_page((config.STATIC_DIR / name).read_text())
    html = html.replace("{{USER_RANGE}}", f"{config.USERNAMES[0]} ~ {config.USERNAMES[-1]}")
    html = brand.apply(html.replace("{{CSRF}}", s["csrf"] if s else ""))
    if s and s["role"] == "admin":
        html = html.replace("{{DEFAULT_PW}}", auth.default_password())
    # Version local JS/CSS by mtime so browsers holding a stale copy fetch the new one.
    html = re.sub(r'"(/static/[^"?]+\.(?:css|js))"',
                  lambda m: f'"{m[1]}?v={int((config.STATIC_DIR / m[1][len("/static/"):]).stat().st_mtime)}"', html)
    return HTMLResponse(html, headers=PAGE_HEADERS)


def home_for(s) -> str:
    if not s:
        return "/login"
    if s["must_change"]:
        return "/password"
    return "/admin" if s["role"] == "admin" else "/dashboard"


@app.get("/")
def index(req: Request):
    return RedirectResponse(home_for(session_of(req)), status_code=302)


@app.get("/login")
def login_page(req: Request):
    s = session_of(req)
    if s:
        return RedirectResponse(home_for(s), status_code=302)
    return render_page(req, "login.html")


@app.get("/password")
def password_page(req: Request):
    s = session_of(req)
    if not s:
        return RedirectResponse("/login", status_code=302)
    return render_page(req, "password.html", s)


@app.get("/dashboard")
def dashboard_page(req: Request):
    s = session_of(req)
    if not s or s["role"] != "user" or s["must_change"]:
        return RedirectResponse(home_for(s), status_code=302)
    return render_page(req, "dashboard.html", s)


@app.get("/admin")
@app.get("/admin/{rest:path}")
def admin_page(req: Request, rest: str = ""):
    s = session_of(req)
    if not s or s["role"] != "admin" or s["must_change"]:
        return RedirectResponse(home_for(s), status_code=302)
    return render_page(req, "admin.html", s)


@app.get("/brand/logo")
def brand_logo():
    p = brand.logo_file()
    if not p:
        raise HTTPException(404)
    return Response(p.read_bytes(), media_type=brand.EXT_TYPES.get(p.suffix[1:], "application/octet-stream"), headers={
        "Cache-Control": "public, max-age=31536000, immutable",   # URL carries ?v=<upload time>
        "X-Content-Type-Options": "nosniff",
        # an SVG opened directly must not run script on the portal origin
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    })


@app.get("/i18n/{code}.js")
def i18n_bundle(code: str):
    """Translation dictionary for the browser (public: login and error pages use it too)."""
    if code not in i18n.LANGS or code == "ko":
        raise HTTPException(404)
    return Response(i18n.js_bundle(code), media_type="text/javascript; charset=utf-8",
                    headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.get("/_rws/unavailable")
def unavailable_page(req: Request):
    html = brand.apply(i18n.apply_page((config.STATIC_DIR / "unavailable.html").read_text()))
    return HTMLResponse(html, status_code=502, headers={"Cache-Control": "no-store"})


# ---- auth API -------------------------------------------------------------

@app.post("/api/auth/login")
def api_login(req: Request, body: dict = Body(...)):
    username = str(body.get("username", "")).strip().lower()
    password = str(body.get("password", ""))
    ip = client_ip(req)
    u = db.q1("SELECT * FROM users WHERE username=?", (username,))
    t = db.now()
    if u and u["locked_until"] and u["locked_until"] > t:
        raise HTTPException(429, tr('로그인 시도가 너무 많습니다. {0}초 후 다시 시도하세요.', u['locked_until'] - t))
    if not u or not auth.verify_password(password, u["password_hash"]):
        if u:
            fc = u["failed_count"] + 1
            locked = t + auth.LOCK_SECONDS if fc >= auth.LOCK_THRESHOLD else None
            db.ex("UPDATE users SET failed_count=?, locked_until=? WHERE username=?",
                  (0 if locked else fc, locked, username))
        db.log_event("auth.login_failed", username=username[:32], ip=ip)
        raise HTTPException(401, tr('아이디 또는 비밀번호가 올바르지 않습니다.'))
    if u["role"] == "user" and u["disabled"]:
        db.log_event("auth.login_disabled", username=username, ip=ip)
        raise HTTPException(403, tr(DISABLED_MSG))
    db.ex("UPDATE users SET failed_count=0, locked_until=NULL, last_login_at=? WHERE username=?", (t, username))
    # Students still on the shared default password must pick their own before using the portal.
    if u["role"] == "user" and not u["must_change"] and password == auth.default_password():
        db.ex("UPDATE users SET must_change=1 WHERE username=?", (username,))
        u = {**u, "must_change": 1}
    if u["role"] == "user" and not u["approved"]:
        db.ex("UPDATE users SET requested_at=? WHERE username=?", (t, username))
        db.log_event("auth.access_request", username=username, actor=username, ip=ip)
    token = auth.create_session(username, ip, req.headers.get("user-agent", ""))
    db.log_event("auth.login", username=username, actor=username, ip=ip, role=u["role"])
    resp = JSONResponse({"ok": True, "next": home_for({**u, "must_change": u["must_change"]})})
    secure = secure_request(req)
    resp.set_cookie(config.COOKIE_NAME_SECURE if secure else config.COOKIE_NAME_PLAIN, token, httponly=True,
                    secure=secure, samesite="strict", path="/", max_age=config.SESSION_TTL_HOURS * 3600)
    return resp


@app.post("/api/auth/logout")
def api_logout(req: Request, s=Depends(api_session)):
    auth.delete_session(session_token(req))
    db.log_event("auth.logout", username=s["username"], actor=s["username"], ip=client_ip(req))
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(config.COOKIE_NAME_SECURE, path="/", secure=True, httponly=True)
    resp.delete_cookie(config.COOKIE_NAME_PLAIN, path="/", httponly=True)
    return resp


@app.get("/api/me")
def api_me(s=Depends(api_session)):
    return {"username": s["username"], "role": s["role"], "must_change": bool(s["must_change"]),
            "approved": bool(s["approved"])}


def _check_new_password(new: str, username: str):
    if len(new) < 8 or len(new) > 64:
        raise ValueError(tr('비밀번호는 8~64자여야 합니다.'))
    if any(c in new for c in ":\n\r"):
        raise ValueError(tr('비밀번호에 콜론(:)이나 줄바꿈은 사용할 수 없습니다.'))
    if new == username:
        raise ValueError(tr('아이디와 같은 비밀번호는 사용할 수 없습니다.'))
    if new == auth.default_password():
        raise ValueError(tr('기본 비밀번호는 사용할 수 없습니다. 다른 비밀번호를 정하세요.'))


@app.post("/api/me/password")
def api_change_password(req: Request, body: dict = Body(...), s=Depends(api_session)):
    cur, new = str(body.get("current", "")), str(body.get("new", ""))
    u = db.q1("SELECT * FROM users WHERE username=?", (s["username"],))
    if not auth.verify_password(cur, u["password_hash"]):
        raise ValueError(tr('현재 비밀번호가 올바르지 않습니다.'))
    if cur == new:
        raise ValueError(tr('새 비밀번호가 현재 비밀번호와 같습니다.'))
    _check_new_password(new, u["username"])
    # Portal login password only; the SSH password is managed separately.
    db.ex("UPDATE users SET password_hash=?, password_plain=NULL, must_change=0 WHERE username=?",
          (auth.hash_password(new), u["username"]))
    auth.delete_user_sessions(u["username"], keep_token=session_token(req))
    db.log_event("auth.password_change", username=u["username"], actor=u["username"], ip=client_ip(req))
    return {"ok": True, "next": "/admin" if u["role"] == "admin" else "/dashboard"}


# ---- shared instance view -------------------------------------------------

def _port_open(username: str, port: int) -> bool:
    try:
        with socket.create_connection((config.container_ip(username), port), timeout=0.4):
            return True
    except OSError:
        return False


def instance_view(username: str, with_checks=False) -> dict:
    u = db.q1("SELECT * FROM users WHERE username=?", (username,))
    st = docker_mgr.state(username)
    s = db.get_settings()
    m = collector.latest["containers"].get(username, {})
    proxies = proxy.list_for(username)
    if with_checks and st.get("status") == "running":
        for p in proxies:
            p["listening"] = _port_open(username, p["port"])
    host = s["ssh_host"]
    return {
        "username": username,
        "ssh_password": u["ssh_password"],
        "approved": bool(u["approved"]),
        "disabled": bool(u["disabled"]),
        "requested_at": u["requested_at"],
        "approved_at": u["approved_at"],
        "last_login_at": u["last_login_at"],
        "last_ssh_at": u["last_ssh_at"],
        "note": u["note"],
        "busy": busy.get(username),
        "container": st,
        "ssh": {"host": host, "port": u["ssh_public_port"], "internal_port": u["ssh_port"], "user": username,
                "command": f"ssh {username}@{host} -p {u['ssh_public_port']}" if u["ssh_public_port"] else None},
        "resources": {"cpus": u["cpus"], "mem_mb": u["mem_mb"], "home_quota_mb": u["home_quota_mb"],
                      "rootfs_mb": u["rootfs_mb"]},
        "usage": {"cpu": m.get("cpu", 0), "mem": m.get("mem", 0), "home_used": m.get("home_used", 0),
                  "rx_bps": m.get("rx_bps", 0), "tx_bps": m.get("tx_bps", 0), "ssh": m.get("ssh", 0)},
        "private_ip": config.container_ip(username),
        "image": u["image"],
        "tool": images.tool(u["image"]),
        "images": images.labels(),
        "proxies": proxies,
        "agent_prompt": agentdoc.render(username),
        "tz": config.TZ,
        "max_extra_proxies": config.MAX_EXTRA_PROXIES,
        "mem_budget": {"capacity_mb": config.mem_capacity_mb(), "fair_mb": fair_mem_mb(),
                       "allocated_mb": allocated_mem_mb(), "max_mb": config.mem_max_mb()},
    }


# ---- student API ----------------------------------------------------------

@app.get("/api/me/overview")
def api_me_overview(s=Depends(require_user)):
    st = db.get_settings()
    out = {"username": s["username"], "approved": bool(s["approved"]), "notice": st["notice"],
           "site_url": st["site_url"]}
    if s["approved"]:
        out["instance"] = instance_view(s["username"], with_checks=True)
    else:
        out["requested_at"] = db.q1("SELECT requested_at FROM users WHERE username=?", (s["username"],))["requested_at"]
    return out


PEERS_TTL = 10  # seconds; the public list polls this, so visitors share one port scan
_peers_cache = {"t": 0.0, "rows": []}
_peers_lock = threading.Lock()


def _peer_rows() -> list[dict]:
    """Published URLs of approved accounts whose app is answering right now."""
    with _peers_lock:
        if time.time() - _peers_cache["t"] < PEERS_TTL:
            return _peers_cache["rows"]
        states = docker_mgr.all_states()
        cands = []
        for u in db.q("SELECT username FROM users WHERE role='user' AND approved=1 ORDER BY username"):
            if states.get(u["username"], {}).get("status") != "running":
                continue
            for p in proxy.list_for(u["username"]):
                cands.append(p)
        with ThreadPoolExecutor(max_workers=16) as ex:
            live = list(ex.map(lambda p: _port_open(p["username"], p["port"]), cands))
        # Only what a visitor sees anyway: no ports, notes or other internals.
        rows = [{"id": p["id"], "username": p["username"], "slug": p["slug"], "is_default": bool(p["is_default"]),
                 "url": p["url"],
                 "description": p.get("description") or ""}
                for p, ok in zip(cands, live) if ok]
        _peers_cache.update(t=time.time(), rows=rows)
        return rows


# ---- public release list (/releases, no login) ---------------------------

TITLE_TTL = 60
_titles: dict[str, tuple[float, str]] = {}   # url -> (fetched_at, <title>)
_TITLE_RE = re.compile(rb"<title[^>]*>(.*?)</title>", re.I | re.S)


def _page_title(row: dict) -> str:
    """<title> of a deployment, fetched through local nginx exactly as a visitor would see it."""
    hit = _titles.get(row["url"])
    if hit and time.time() - hit[0] < TITLE_TTL:
        return hit[1]
    title = ""
    try:
        path = proxy.path_for(row["username"], row["slug"])
        r = urllib.request.Request(f"http://127.0.0.1{path}",
                                   headers={"Host": urllib.parse.urlparse(db.get_settings()["site_url"]).hostname or config.SITE_DOMAIN,
                                            "User-Agent": "rws-release-list"})
        with urllib.request.urlopen(r, timeout=2) as resp:
            if "html" in (resp.headers.get("content-type") or ""):
                m = _TITLE_RE.search(resp.read(65536))
                if m:
                    title = html_lib.unescape(m[1].decode("utf-8", "replace")).strip()[:80]
    except Exception:
        pass
    _titles[row["url"]] = (time.time(), title)
    return title


@app.get("/releases")
def releases_page(req: Request):
    return render_page(req, "releases.html")


@lru_cache(maxsize=512)
def _qr_svg(url: str) -> bytes:
    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="svg", border=2, omitsize=True, xmldecl=False,
                                    dark="#000", light="#fff")
    return buf.getvalue()


@app.get("/api/public/qr.svg")
def api_public_qr(req: Request, u: str = ""):
    """QR code (SVG) for a page on this site: the release list and student deployments, shown large on screen.
    Only this site's own addresses, so it is not a general-purpose QR service."""
    p = urllib.parse.urlparse(u)
    hosts = {config.SITE_DOMAIN, urllib.parse.urlparse(db.get_settings()["site_url"]).hostname, req.url.hostname}
    if len(u) > 500 or p.scheme not in ("http", "https") or p.hostname not in hosts:
        raise HTTPException(400, tr('이 사이트의 주소만 QR 코드로 만들 수 있습니다.'))
    return Response(_qr_svg(u), media_type="image/svg+xml", headers={"Cache-Control": "public, max-age=86400"})


VOTER_COOKIE = "rws_voter"
# Path-scoped so the cookie only ever goes to this API, never to the portal or to student apps.
VOTER_COOKIE_PATH = "/api/public/"
_VOTER_RE = re.compile(r"^[A-Za-z0-9_-]{20,40}$")
LIKE_LIMIT = (300, 600)            # like/unlike actions per visitor IP per 10 minutes (a class may share one NAT IP)
_like_hits: dict[str, list[float]] = {}
_like_lock = threading.Lock()


def _voter(req: Request) -> tuple[str, bool]:
    """(voter id, is_new). Anonymous: one random id per browser."""
    v = req.cookies.get(VOTER_COOKIE, "")
    if _VOTER_RE.match(v):
        return v, False
    return secrets.token_urlsafe(18), True


def _with_voter(req: Request, resp: Response, voter: str, new: bool) -> Response:
    if new:
        resp.set_cookie(VOTER_COOKIE, voter, max_age=365 * 86400, path=VOTER_COOKIE_PATH, httponly=True,
                        secure=secure_request(req), samesite="lax")
    return resp


def _like_counts(ids: list[int], voter: str) -> tuple[dict[int, int], set[int]]:
    if not ids:
        return {}, set()
    marks = ",".join("?" * len(ids))
    counts = {r["proxy_id"]: r["n"] for r in db.q(
        f"SELECT proxy_id, COUNT(*) n FROM proxy_likes WHERE proxy_id IN ({marks}) GROUP BY proxy_id", tuple(ids))}
    mine = {r["proxy_id"] for r in db.q(
        f"SELECT proxy_id FROM proxy_likes WHERE voter=? AND proxy_id IN ({marks})", (voter, *ids))}
    return counts, mine


@app.get("/api/public/releases")
def api_public_releases(req: Request):
    voter, new = _voter(req)
    rows = _peer_rows()
    with ThreadPoolExecutor(max_workers=8) as ex:
        titles = list(ex.map(_page_title, rows))
    counts, mine = _like_counts([r["id"] for r in rows], voter)
    out = [{**r, "title": t, "likes": counts.get(r["id"], 0), "liked": r["id"] in mine} for r, t in zip(rows, titles)]
    return _with_voter(req, JSONResponse({"rows": out, "checked_at": int(_peers_cache["t"])},
                                    headers={"Cache-Control": "no-store"}), voter, new)


def _visitor_ip(req: Request) -> str:
    """Real visitor address: the gateway puts it first in X-Forwarded-For (X-Real-IP is the gateway itself)."""
    xff = req.headers.get("x-forwarded-for", "")
    return xff.split(",")[0].strip() or client_ip(req)


@app.post("/api/public/releases/{pid}/like")
def api_public_like(pid: int, req: Request, body: dict = Body(...)):
    ip = _visitor_ip(req)
    t = time.time()
    with _like_lock:
        hits = [h for h in _like_hits.get(ip, []) if t - h < LIKE_LIMIT[1]]
        if len(hits) >= LIKE_LIMIT[0]:
            raise HTTPException(429, tr('잠시 후 다시 시도하세요.'))
        hits.append(t)
        _like_hits[ip] = hits
    # Only sites that are on the list (approved account) can be liked.
    p = db.q1("SELECT p.id FROM proxies p JOIN users u ON u.username = p.username "
              "WHERE p.id=? AND u.approved=1 AND u.role='user'", (pid,))
    if not p:
        raise HTTPException(404, tr('존재하지 않는 사이트입니다.'))
    voter, new = _voter(req)
    if body.get("liked", True):
        db.ex("INSERT OR IGNORE INTO proxy_likes(proxy_id, voter, created_at) VALUES(?,?,?)", (pid, voter, db.now()))
    else:
        db.ex("DELETE FROM proxy_likes WHERE proxy_id=? AND voter=?", (pid, voter))
    counts, mine = _like_counts([pid], voter)
    return _with_voter(req, JSONResponse({"likes": counts.get(pid, 0), "liked": pid in mine}), voter, new)


REQUEST_COOLDOWN = 60  # seconds between manual access requests


@app.post("/api/me/request")
def api_me_request(req: Request, s=Depends(require_user)):
    """Send (or re-send) an access request without logging in again."""
    u = db.q1("SELECT approved, requested_at FROM users WHERE username=?", (s["username"],))
    if u["approved"]:
        raise HTTPException(400, tr('이미 승인된 계정입니다.'))
    t = db.now()
    if u["requested_at"] and t - u["requested_at"] < REQUEST_COOLDOWN:
        raise HTTPException(429, tr('{0}초 후 다시 요청할 수 있습니다.', REQUEST_COOLDOWN - (t - u['requested_at'])))
    db.ex("UPDATE users SET requested_at=? WHERE username=?", (t, s["username"]))
    db.log_event("auth.access_request", username=s["username"], actor=s["username"], ip=client_ip(req), manual=True)
    return {"ok": True, "requested_at": t}


@app.post("/api/me/instance/{action}")
def api_me_instance(action: str, req: Request, s=Depends(require_approved)):
    if action not in ("start", "restart"):
        raise HTTPException(404)
    u = s["username"]
    (docker_mgr.start if action == "start" else docker_mgr.restart)(u)
    db.log_event(f"instance.{action}", username=u, actor=u, ip=client_ip(req))
    agentdoc.sync_async(u)
    return {"ok": True}


@app.post("/api/me/proxies")
def api_me_proxy_add(req: Request, body: dict = Body(...), s=Depends(require_approved)):
    slug, port = str(body.get("slug", "")).strip().lower(), int(body.get("port", 0))
    strip = bool(body.get("strip_prefix", True))
    proxy.add(s["username"], slug, port, strip, body.get("description", ""))
    db.log_event("proxy.add", username=s["username"], actor=s["username"], ip=client_ip(req), slug=slug, port=port,
                 strip_prefix=strip)
    agentdoc.sync_async(s["username"])
    return {"ok": True}


@app.patch("/api/me/proxies/{pid}")
def api_me_proxy_update(pid: int, req: Request, body: dict = Body(...), s=Depends(require_approved)):
    port = int(body["port"]) if body.get("port") is not None else None
    strip = bool(body["strip_prefix"]) if "strip_prefix" in body else None
    desc = body.get("description") if "description" in body else None
    p = proxy.update(s["username"], pid, port, strip, desc)
    db.log_event("proxy.update", username=s["username"], actor=s["username"], ip=client_ip(req),
                 slug=p["slug"], port=port, old_port=p["port"], strip_prefix=strip, description=desc)
    agentdoc.sync_async(s["username"])
    return {"ok": True}


@app.delete("/api/me/proxies/{pid}")
def api_me_proxy_delete(pid: int, req: Request, s=Depends(require_approved)):
    p = proxy.delete(s["username"], pid)
    db.log_event("proxy.delete", username=s["username"], actor=s["username"], ip=client_ip(req), slug=p["slug"])
    agentdoc.sync_async(s["username"])
    return {"ok": True}


# ---- admin: instances -----------------------------------------------------

def _user_or_404(username: str):
    u = db.q1("SELECT * FROM users WHERE username=? AND role='user'", (username,))
    if not u:
        raise HTTPException(404, tr('존재하지 않는 계정입니다.'))
    return u


def do_action(username: str, action: str, actor: str, ip: str):
    """Run one admin action against an instance. Raises on failure."""
    with _busy_lock:
        if busy.get(username):
            raise ValueError(tr('{0}: 다른 작업({1})이 진행 중입니다.', username, busy[username]))
        busy[username] = action
    try:
        u = _user_or_404(username)
        if action == "approve":
            if u["disabled"]:
                raise ValueError(tr('비활성화된 계정입니다. 먼저 활성화하세요.'))
            # The pending request is handled; a later login opens a new one.
            db.ex("UPDATE users SET approved=1, approved_at=?, requested_at=NULL WHERE username=?", (db.now(), username))
            docker_mgr.start(username)
            proxy.apply()
        elif action == "revoke":
            db.ex("UPDATE users SET approved=0, requested_at=NULL WHERE username=?", (username,))
            docker_mgr.stop(username)
            proxy.apply()
        elif action == "disable":
            # Keeps files and settings; only switches the account off and frees its share of RAM.
            db.ex("UPDATE users SET disabled=1, approved=0, requested_at=NULL WHERE username=?", (username,))
            auth.delete_user_sessions(username)
            docker_mgr.stop(username)
            proxy.apply()
        elif action == "enable":
            # Back to "not approved": the admin approves it (or the student requests access) as usual.
            db.ex("UPDATE users SET disabled=0, requested_at=NULL WHERE username=?", (username,))
        elif action in ("start", "restart"):
            if not u["approved"]:
                raise ValueError(tr('승인되지 않은 계정은 시작할 수 없습니다.'))
            (docker_mgr.start if action == "start" else docker_mgr.restart)(username)
        elif action == "stop":
            docker_mgr.stop(username)
        elif action == "reset":
            # A reset hands the account to a new student, so the previous student's credentials go:
            # portal password back to the default (must change on next login), new SSH password
            # (applied when the container is recreated below), web sessions logged out.
            db.ex("UPDATE users SET password_hash=?, password_plain=NULL, failed_count=0, locked_until=NULL, "
                  "must_change=1, ssh_password=? WHERE username=?",
                  (auth.hash_password(auth.default_password()), auth.generate_ssh_password(), username))
            auth.delete_user_sessions(username)
            docker_mgr.reset(username, start_after=bool(u["approved"]))
            # A reset hands the account to a new student: their deployments go too.
            removed = proxy.reset_for(username)
            proxy.apply()
            if removed:
                db.log_event("proxy.reset", username=username, actor=actor, ip=ip, removed=removed)
        elif action == "reset_password":
            db.ex("UPDATE users SET password_hash=?, password_plain=NULL, failed_count=0, locked_until=NULL, "
                  "must_change=1 WHERE username=?", (auth.hash_password(auth.default_password()), username))
            auth.delete_user_sessions(username)
        elif action == "ssh_password":
            pw = auth.generate_ssh_password()
            db.ex("UPDATE users SET ssh_password=? WHERE username=?", (pw, username))
            docker_mgr.set_password(username, pw)
        elif action == "kick":
            auth.delete_user_sessions(username)
        else:
            raise ValueError(tr('알 수 없는 작업입니다.'))
        db.log_event(f"admin.{action}", username=username, actor=actor, ip=ip)
        if action in ("approve", "start", "restart", "reset"):
            agentdoc.sync_async(username)
    except Exception as e:
        db.log_event(f"admin.{action}.failed", username=username, actor=actor, ip=ip, error=str(e)[:300])
        raise
    finally:
        busy.pop(username, None)


@app.get("/api/admin/overview")
def api_admin_overview(s=Depends(require_admin)):
    states = docker_mgr.all_states()
    metrics = collector.latest["containers"]
    users = db.q("SELECT * FROM users WHERE role='user' ORDER BY username")
    st = db.get_settings()
    items = []
    for u in users:
        name = u["username"]
        m = metrics.get(name, {})
        items.append({
            "username": name, "approved": bool(u["approved"]), "disabled": bool(u["disabled"]),
            "requested_at": u["requested_at"],
            "last_login_at": u["last_login_at"], "last_ssh_at": u["last_ssh_at"], "note": u["note"],
            "ssh_port": u["ssh_port"], "ssh_public_port": u["ssh_public_port"], "private_ip": config.container_ip(name),
            "status": states.get(name, {}).get("status", "none"),
            "busy": busy.get(name),
            "cpus": u["cpus"], "mem_mb": u["mem_mb"], "home_quota_mb": u["home_quota_mb"], "image": u["image"],
            "container_image": states.get(name, {}).get("image"),
            "cpu": m.get("cpu", 0), "mem": m.get("mem", 0), "home_used": m.get("home_used", 0),
            "ssh_sessions": m.get("ssh", 0),
            "proxies": db.q1("SELECT COUNT(*) n FROM proxies WHERE username=?", (name,))["n"],
        })
    return {
        "users": items,
        "setup_fails": setup.fail_count(),
        "summary": {
            "total": len(items),
            "active": sum(not i["disabled"] for i in items),
            "approved": sum(i["approved"] for i in items),
            "running": sum(i["status"] == "running" for i in items),
            "pending_requests": sum((not i["approved"]) and (not i["disabled"]) and bool(i["requested_at"]) for i in items),
            "ssh_sessions": sum(i["ssh_sessions"] for i in items),
            "quota_allocated_mb": sum(i["home_quota_mb"] for i in items if i["approved"]),
            "mem_allocated_mb": sum(i["mem_mb"] for i in items if not i["disabled"]),
            "mem_capacity_mb": config.mem_capacity_mb(),
            "mem_fair_mb": fair_mem_mb(),
            "mem_max_mb": config.mem_max_mb(),
        },
        "host": collector.latest["host"],
        "ssh_host": st["ssh_host"],
    }


@app.get("/api/admin/users/{username}")
def api_admin_user(username: str, s=Depends(require_admin)):
    _user_or_404(username)
    return instance_view(username, with_checks=True)


@app.post("/api/admin/users/{username}/action")
def api_admin_action(username: str, req: Request, body: dict = Body(...), s=Depends(require_admin)):
    do_action(username, str(body.get("action")), s["username"], client_ip(req))
    return {"ok": True}


@app.post("/api/admin/users/{username}/password")
def api_admin_set_password(username: str, req: Request, body: dict = Body(...), s=Depends(require_admin)):
    """Set a student's portal login password (e.g. when they forgot a changed one)."""
    _user_or_404(username)
    pw = str(body.get("password", ""))
    _check_new_password(pw, username)
    # A password the admin set is a temporary one: the student picks their own on next login.
    db.ex("UPDATE users SET password_hash=?, password_plain=NULL, failed_count=0, locked_until=NULL, must_change=1 "
          "WHERE username=?", (auth.hash_password(pw), username))
    auth.delete_user_sessions(username)
    db.log_event("admin.set_password", username=username, actor=s["username"], ip=client_ip(req))
    return {"ok": True}


@app.post("/api/admin/bulk")
def api_admin_bulk(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    action = str(body.get("action"))
    names = [n for n in body.get("usernames", []) if n in config.USERNAMES]
    if action not in ("approve", "revoke", "disable", "enable", "start", "stop", "restart", "reset",
                      "reset_password", "ssh_password", "kick"):
        raise ValueError(tr('알 수 없는 작업입니다.'))
    ip = client_ip(req)

    def run(n):
        try:
            do_action(n, action, s["username"], ip)
        except Exception as e:
            log.warning("bulk %s %s failed: %s", action, n, e)

    for n in names:
        _bulk_pool.submit(run, n)
    return {"ok": True, "queued": len(names)}


@app.patch("/api/admin/users/{username}")
def api_admin_update_user(username: str, req: Request, body: dict = Body(...), s=Depends(require_admin)):
    u = _user_or_404(username)
    changes = {}
    if "ssh_port" in body:
        port = int(body["ssh_port"])
        if not (1024 <= port <= 65535) or port in (config.LISTEN_PORT,):
            raise ValueError(tr('SSH 포트는 1024~65535 범위여야 합니다.'))
        if db.q1("SELECT 1 FROM users WHERE ssh_port=? AND username != ?", (port, username)):
            raise ValueError(tr('{0}번 포트는 이미 다른 계정에 할당되어 있습니다.', port))
        changes["ssh_port"] = port
    if "ssh_public_port" in body:
        pub = int(body["ssh_public_port"] or 0) or None
        if pub is not None:
            if not (1 <= pub <= 65535):
                raise ValueError(tr('외부 SSH 포트는 1~65535 범위여야 합니다.'))
            if db.q1("SELECT 1 FROM users WHERE ssh_public_port=? AND username != ?", (pub, username)):
                raise ValueError(tr('외부 포트 {0}번은 이미 다른 계정에 지정되어 있습니다.', pub))
        changes["ssh_public_port"] = pub
    if "home_quota_mb" in body:
        changes["home_quota_mb"] = max(128, min(int(body["home_quota_mb"]), 20480))
    if "rootfs_mb" in body:
        changes["rootfs_mb"] = max(256, min(int(body["rootfs_mb"]), 10240))
    if "mem_mb" in body:
        changes["mem_mb"] = max(128, min(int(body["mem_mb"]), config.mem_max_mb()))
    if "cpus" in body:
        changes["cpus"] = max(0.1, min(float(body["cpus"]), 4.0))
    if "note" in body:
        changes["note"] = str(body["note"])[:200]
    if "image" in body:
        if not images.exists(body["image"]):
            raise ValueError(tr('알 수 없는 이미지입니다.'))
        changes["image"] = body["image"]
    changes = {k: v for k, v in changes.items() if u[k] != v}
    if not changes:
        return {"ok": True, "recreated": False}
    db.ex(f"UPDATE users SET {', '.join(k + '=?' for k in changes)} WHERE username=?",
          (*changes.values(), username))
    recreated = False
    c = docker_mgr.get_container(username)
    if c:
        if "home_quota_mb" in changes:
            docker_mgr.set_home_quota(username, changes["home_quota_mb"])
        if "ssh_port" in changes or "rootfs_mb" in changes or "image" in changes:
            docker_mgr.recreate(username, start_after=c.status == "running")
            recreated = True
        elif "mem_mb" in changes or "cpus" in changes:
            nu = _user_or_404(username)
            docker_mgr.apply_resources(username, nu["mem_mb"], nu["cpus"])
    db.log_event("admin.update", username=username, actor=s["username"], ip=client_ip(req),
                 **{k: v for k, v in changes.items()})
    agentdoc.sync_async(username)
    over = allocated_mem_mb() - config.mem_capacity_mb()
    return {"ok": True, "recreated": recreated,
            "warning": tr('전체 메모리 할당이 수용량보다 {0}MB 많습니다 (동시에 모두 쓰면 호스트 메모리 부족).', over) if over > 0 else None}


@app.post("/api/admin/memory/distribute")
def api_admin_distribute_memory(req: Request, body: dict = Body(default={}), s=Depends(require_admin)):
    """Set the memory limit of several active accounts at once (applied live to existing containers).
    usernames: target accounts (default: every active account). mem_mb: limit for each; omitted =
    what is left of the capacity after the other active accounts, split evenly among the targets."""
    active = {u["username"]: u["mem_mb"] for u in
              db.q("SELECT username, mem_mb FROM users WHERE role='user' AND disabled=0")}
    names = sorted(n for n in (body.get("usernames") or active) if n in active)
    if not names:
        raise ValueError(tr('메모리를 나눌 활성 계정이 없습니다.'))
    if body.get("mem_mb"):
        mem = int(body["mem_mb"])
    else:
        others = sum(v for n, v in active.items() if n not in names)
        mem = (config.mem_capacity_mb() - others) // len(names) // 64 * 64
    mem = max(128, min(mem, config.mem_max_mb()))
    failed = {}
    for n in names:
        old = active[n]
        db.ex("UPDATE users SET mem_mb=? WHERE username=?", (mem, n))
        try:
            u = _user_or_404(n)
            docker_mgr.apply_resources(n, mem, u["cpus"])
        except Exception as e:   # e.g. new limit below what the container is using right now
            db.ex("UPDATE users SET mem_mb=? WHERE username=?", (old, n))
            failed[n] = str(e)[:200]
    done = [n for n in names if n not in failed]
    db.log_event("admin.memory_distribute", actor=s["username"], ip=client_ip(req), mem_mb=mem,
                 usernames=done, failed=list(failed))
    if done:
        agentdoc.sync_async(*done)
    over = allocated_mem_mb() - config.mem_capacity_mb()
    return {"ok": True, "mem_mb": mem, "updated": done, "failed": failed,
            "warning": tr('전체 메모리 할당이 수용량보다 {0}MB 많습니다.', over) if over > 0 else None}


@app.post("/api/admin/ports/assign")
def api_admin_assign_ports(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    """Assign sequential SSH ports (start, start+1, ...) to every account, user00 onward (stored only;
    running containers pick them up when recreated)."""
    start = int(body.get("start", 0))
    if not (1024 <= start <= 65535 - config.USER_COUNT):
        raise ValueError(tr('시작 포트가 올바르지 않습니다.'))
    db.ex("UPDATE users SET ssh_port = -ssh_port WHERE role='user'")
    for i, n in enumerate(config.USERNAMES):
        db.ex("UPDATE users SET ssh_port=? WHERE username=?", (start + i, n))
    db.set_settings({"ssh_port_start": start})
    db.log_event("admin.ports_assign", actor=s["username"], ip=client_ip(req), start=start)
    return {"ok": True}


@app.post("/api/admin/ports/public")
def api_admin_public_ports(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    """Set gateway (external) SSH ports in bulk: {"mapping": {"user01": 38821, ...}}."""
    mapping = {u: (int(p) if p else None) for u, p in (body.get("mapping") or {}).items() if u in config.USERNAMES}
    if not mapping:
        raise ValueError(tr('입력된 매핑이 없습니다. 예: user01 38821'))
    ports = [p for p in mapping.values() if p is not None]
    if any(not (1 <= p <= 65535) for p in ports):
        raise ValueError(tr('포트는 1~65535 범위여야 합니다.'))
    if len(set(ports)) != len(ports):
        raise ValueError(tr('같은 외부 포트가 여러 계정에 지정되어 있습니다.'))
    for u, p in mapping.items():
        if p is None:
            continue
        other = db.q1("SELECT username FROM users WHERE ssh_public_port=? AND username != ?", (p, u))
        if other and other["username"] not in mapping:
            raise ValueError(tr('외부 포트 {0}번은 이미 {1}에 지정되어 있습니다.', p, other['username']))
    db.ex("UPDATE users SET ssh_public_port=NULL WHERE username IN (%s)" % ",".join("?" * len(mapping)), tuple(mapping))
    for u, p in mapping.items():
        db.ex("UPDATE users SET ssh_public_port=? WHERE username=?", (p, u))
    db.log_event("admin.ports_public", actor=s["username"], ip=client_ip(req), count=len(mapping))
    agentdoc.sync_async(*mapping)
    return {"ok": True, "updated": len(mapping)}


@app.get("/api/admin/ports")
def api_admin_ports(s=Depends(require_admin)):
    states = docker_mgr.all_states()
    checks = portcheck.last_results()
    rows = []
    for u in db.q("SELECT username, approved, note, ssh_port, ssh_public_port FROM users WHERE role='user' ORDER BY username"):
        rows.append({**u, "status": states.get(u["username"], {}).get("status", "none"),
                     "check": checks.get(u["username"])})
    return {"rows": rows, "ssh_host": db.get_settings()["ssh_host"]}


@app.post("/api/admin/ports/check")
def api_admin_ports_check(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    names = [n for n in body.get("usernames", []) if n in config.USERNAMES]
    if not names:
        raise ValueError(tr('점검할 계정을 선택하세요.'))
    overrides = {u: int(p) for u, p in (body.get("overrides") or {}).items() if u in config.USERNAMES and p}
    results = portcheck.check(names, overrides)
    summary = {}
    for r in results.values():
        summary[r["status"]] = summary.get(r["status"], 0) + 1
    db.log_event("admin.ports_check", actor=s["username"], ip=client_ip(req), count=len(names), **summary)
    return {"results": results}


@app.get("/api/admin/proxies")
def api_admin_proxies(s=Depends(require_admin)):
    """Every published URL with its live state. Only approved accounts are routed by nginx."""
    states = docker_mgr.all_states()
    since = db.now() - 86400
    hits = {(r["username"], r["slug"]): r["n"] for r in db.q(
        "SELECT username, slug, SUM(requests) n FROM proxy_hourly WHERE hour >= ? GROUP BY username, slug", (since,))}
    rows = []
    for u in db.q("SELECT username, note FROM users WHERE role='user' AND approved=1 ORDER BY username"):
        status = states.get(u["username"], {}).get("status", "none")
        for p in proxy.list_for(u["username"]):
            rows.append({**p, "note": u["note"], "instance": status, "requests_24h": hits.get((u["username"], p["slug"]), 0)})

    def state_of(r):
        if r["instance"] != "running":
            return "stopped"
        return "open" if _port_open(r["username"], r["port"]) else "idle"

    with ThreadPoolExecutor(max_workers=16) as ex:
        for r, st in zip(rows, ex.map(state_of, rows)):
            r["state"] = st
    return {"rows": rows}


@app.post("/api/admin/users/{username}/proxies")
def api_admin_proxy_add(username: str, req: Request, body: dict = Body(...), s=Depends(require_admin)):
    _user_or_404(username)
    slug, port = str(body.get("slug", "")).strip().lower(), int(body.get("port", 0))
    strip = bool(body.get("strip_prefix", True))
    proxy.add(username, slug, port, strip, body.get("description", ""))
    db.log_event("proxy.add", username=username, actor=s["username"], ip=client_ip(req), slug=slug, port=port,
                 strip_prefix=strip)
    agentdoc.sync_async(username)
    return {"ok": True}


@app.patch("/api/admin/users/{username}/proxies/{pid}")
def api_admin_proxy_update(username: str, pid: int, req: Request, body: dict = Body(...), s=Depends(require_admin)):
    port = int(body["port"]) if body.get("port") is not None else None
    strip = bool(body["strip_prefix"]) if "strip_prefix" in body else None
    desc = body.get("description") if "description" in body else None
    p = proxy.update(username, pid, port, strip, desc)
    db.log_event("proxy.update", username=username, actor=s["username"], ip=client_ip(req),
                 slug=p["slug"], port=port, old_port=p["port"], strip_prefix=strip, description=desc)
    agentdoc.sync_async(username)
    return {"ok": True}


@app.delete("/api/admin/users/{username}/proxies/{pid}")
def api_admin_proxy_delete(username: str, pid: int, req: Request, s=Depends(require_admin)):
    p = proxy.delete(username, pid)
    db.log_event("proxy.delete", username=username, actor=s["username"], ip=client_ip(req), slug=p["slug"])
    agentdoc.sync_async(username)
    return {"ok": True}


@app.get("/api/admin/users/{username}/logs")
def api_admin_logs(username: str, tail: int = 300, s=Depends(require_admin)):
    _user_or_404(username)
    return {"logs": docker_mgr.logs(username, tail=max(10, min(tail, 2000)))}


# ---- admin: monitoring ----------------------------------------------------

RANGES = {"1h": 3600, "6h": 6 * 3600, "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400}


def _bucket(rng: str):
    span = RANGES.get(rng, 3600)
    return span, max(config.COLLECT_INTERVAL, span // 240)


@app.get("/api/admin/monitor/current")
def api_monitor_current(s=Depends(require_admin)):
    import platform
    import psutil
    return {
        "ts": collector.latest["ts"], "host": collector.latest["host"],
        "containers": collector.latest["containers"],
        "system": {
            "hostname": socket.gethostname(), "kernel": platform.release(),
            "os": platform.freedesktop_os_release().get("PRETTY_NAME", "") if hasattr(platform, "freedesktop_os_release") else "",
            "cpus": psutil.cpu_count(), "boot_time": int(psutil.boot_time()),
            "image": docker_mgr.image_info(),
        },
    }


@app.get("/api/admin/monitor/history")
def api_monitor_history(range: str = "1h", s=Depends(require_admin)):
    span, b = _bucket(range)
    since = db.now() - span
    if span <= config.RAW_RETENTION_DAYS * 86400:
        rows = db.q(f"SELECT (ts/{b})*{b} t, AVG(cpu) cpu, AVG(mem_used) mem_used, MAX(mem_total) mem_total, "
                    f"MAX(data_used) data_used, MAX(disk_used) disk_used, AVG(rx_bps) rx_bps, AVG(tx_bps) tx_bps, "
                    f"AVG(load1) load1, MAX(running) running, MAX(ssh_total) ssh_total "
                    f"FROM metrics_host WHERE ts >= ? GROUP BY t ORDER BY t", (since,))
    else:
        rows = db.q("SELECT hour t, cpu_avg cpu, mem_avg mem_used, data_used, disk_used, "
                    "rx_bytes/3600.0 rx_bps, tx_bytes/3600.0 tx_bps, running_max running "
                    "FROM metrics_host_hourly WHERE hour >= ? ORDER BY hour", (since,))
    return {"range": range, "bucket": b, "points": rows}


@app.get("/api/admin/users/{username}/metrics")
def api_user_metrics(username: str, range: str = "1h", s=Depends(require_admin)):
    _user_or_404(username)
    span, b = _bucket(range)
    rows = db.q(f"SELECT (ts/{b})*{b} t, AVG(cpu) cpu, AVG(mem) mem, MAX(mem_limit) mem_limit, "
                f"AVG(rx_bps) rx_bps, AVG(tx_bps) tx_bps, MAX(home_used) home_used, MAX(ssh) ssh "
                f"FROM metrics_container WHERE username=? AND ts >= ? GROUP BY t ORDER BY t",
                (username, db.now() - span))
    return {"range": range, "bucket": b, "points": rows}


# ---- admin: events / analytics / export -----------------------------------

def _events_query(type_: str, username: str, before: int | None, limit: int):
    where, args = [], []
    if type_:
        where.append("type LIKE ?")
        args.append(type_.rstrip("*") + "%")
    if username:
        where.append("username = ?")
        args.append(username)
    if before:
        where.append("id < ?")
        args.append(before)
    sql = "SELECT * FROM events" + (" WHERE " + " AND ".join(where) if where else "")
    return db.q(sql + " ORDER BY id DESC LIMIT ?", (*args, limit))


@app.get("/api/admin/events")
def api_events(type: str = "", username: str = "", before: int | None = None, limit: int = 100,
               s=Depends(require_admin)):
    rows = _events_query(type, username, before, max(1, min(limit, 500)))
    for r in rows:
        r["detail"] = json.loads(r["detail"]) if r["detail"] else None
    return {"events": rows}


@app.get("/api/admin/events.csv")
def api_events_csv(type: str = "", username: str = "", s=Depends(require_admin)):
    rows = _events_query(type, username, None, 1_000_000)
    buf = io.StringIO()
    buf.write("﻿")
    w = csv.writer(buf)
    w.writerow(["id", "ts_kst", "type", "username", "actor", "ip", "detail"])
    for r in rows:
        w.writerow([r["id"], time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(r["ts"] + 9 * 3600)),
                    r["type"], r["username"], r["actor"], r["ip"], r["detail"] or ""])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="rws-events.csv"'})


KST = 9 * 3600


@app.get("/api/admin/analytics")
def api_analytics(days: int = 30, s=Depends(require_admin)):
    days = max(1, min(days, 365))
    since = (db.now() + KST) // 86400 * 86400 - KST - (days - 1) * 86400
    count = lambda sql, a=(): db.q1(sql, a)["n"] or 0
    totals = {
        "web_logins": count("SELECT COUNT(*) n FROM events WHERE type='auth.login'"),
        "web_users": count("SELECT COUNT(DISTINCT username) n FROM events WHERE type='auth.login' AND username != 'admin'"),
        "ssh_logins": count("SELECT COUNT(*) n FROM events WHERE type='ssh.login'"),
        "ssh_users": count("SELECT COUNT(DISTINCT username) n FROM events WHERE type='ssh.login'"),
        "ssh_failed": count("SELECT COALESCE(SUM(json_extract(detail,'$.count')),0) n FROM events WHERE type='ssh.failed'"),
        "ssh_scans": count("SELECT COALESCE(SUM(json_extract(detail,'$.count')),0) n FROM events WHERE type='ssh.scan'"),
        "proxy_requests": count("SELECT COALESCE(SUM(requests),0) n FROM proxy_hourly"),
        "proxy_bytes": count("SELECT COALESCE(SUM(bytes),0) n FROM proxy_hourly"),
        "oom_kills": count("SELECT COUNT(*) n FROM events WHERE type='container.oom'"),
        "admin_actions": count("SELECT COUNT(*) n FROM events WHERE type LIKE 'admin.%'"),
        "resets": count("SELECT COUNT(*) n FROM events WHERE type='admin.reset'"),
        "peak_running": max(count("SELECT MAX(running) n FROM metrics_host"),
                            count("SELECT MAX(running_max) n FROM metrics_host_hourly")),
        "peak_ssh": count("SELECT MAX(ssh_total) n FROM metrics_host"),
        "since": db.q1("SELECT MIN(ts) n FROM events")["n"],
    }
    daily = {}
    for r in db.q(f"SELECT (ts+{KST})/86400 d, type, COUNT(*) n FROM events WHERE ts >= ? "
                  f"AND type IN ('auth.login','ssh.login') GROUP BY d, type", (since,)):
        daily.setdefault(r["d"], {})[r["type"]] = r["n"]
    for r in db.q(f"SELECT (hour+{KST})/86400 d, SUM(requests) n FROM proxy_hourly WHERE hour >= ? GROUP BY d", (since,)):
        daily.setdefault(r["d"], {})["proxy"] = r["n"]
    series = []
    for i in range(days):
        d = (since + KST) // 86400 + i
        v = daily.get(d, {})
        series.append({"day": d * 86400 - KST, "web": v.get("auth.login", 0), "ssh": v.get("ssh.login", 0),
                       "proxy": v.get("proxy", 0)})
    by_hour = [0] * 24
    for r in db.q(f"SELECT ((ts+{KST})%86400)/3600 h, COUNT(*) n FROM events "
                  f"WHERE type IN ('auth.login','ssh.login') GROUP BY h"):
        by_hour[r["h"]] = r["n"]
    per_user = []
    for u in db.q("SELECT username, approved, last_login_at, last_ssh_at FROM users WHERE role='user' ORDER BY username"):
        n = u["username"]
        agg = db.q1("SELECT AVG(cpu) cpu, MAX(mem) mem FROM metrics_container WHERE username=?", (n,))
        per_user.append({
            **u,
            "web_logins": count("SELECT COUNT(*) n FROM events WHERE type='auth.login' AND username=?", (n,)),
            "ssh_logins": count("SELECT COUNT(*) n FROM events WHERE type='ssh.login' AND username=?", (n,)),
            "proxy_requests": count("SELECT COALESCE(SUM(requests),0) n FROM proxy_hourly WHERE username=?", (n,)),
            "avg_cpu": agg["cpu"] or 0, "peak_mem": agg["mem"] or 0,
            "home_used": collector.latest["containers"].get(n, {}).get("home_used", 0),
        })
    return {"totals": totals, "daily": series, "by_hour": by_hour, "per_user": per_user}


@app.get("/api/admin/export")
def api_export(s=Depends(require_admin)):
    """Full JSON dump of the collected data (for reports / portfolio)."""
    def gen():
        yield '{"exported_at": %d' % db.now()
        tables = {
            "users": "SELECT username, approved, requested_at, approved_at, ssh_port, ssh_public_port, home_quota_mb, rootfs_mb, "
                     "mem_mb, cpus, note, created_at, last_login_at, last_ssh_at FROM users WHERE role='user'",
            "proxies": "SELECT username, slug, port, is_default, created_at FROM proxies",
            "events": "SELECT * FROM events ORDER BY id",
            "metrics_host_hourly": "SELECT * FROM metrics_host_hourly ORDER BY hour",
            "metrics_container_hourly": "SELECT * FROM metrics_container_hourly ORDER BY hour",
            "proxy_hourly": "SELECT * FROM proxy_hourly ORDER BY hour",
        }
        for name, sql in tables.items():
            yield f', "{name}": ' + json.dumps(db.q(sql), ensure_ascii=False)
        yield "}"
    db.log_event("admin.export", actor=s["username"])
    return StreamingResponse(gen(), media_type="application/json", headers={
        "Content-Disposition": f'attachment; filename="rws-export-{time.strftime("%Y%m%d")}.json"'})


@app.get("/api/admin/settings")
def api_get_settings(s=Depends(require_admin)):
    return {**db.get_settings(), "fair_mem_mb": fair_mem_mb(), "mem_capacity_mb": config.mem_capacity_mb(),
            "detected_host_mem_mb": config.detected_host_mem_mb(),
            "images": images.labels(), "brand_name": brand.name(), "logo_url": brand.logo_url(),
            "brand_default": config.BRAND, "logo_max_kb": brand.LOGO_MAX_BYTES // 1024,
            "langs": i18n.LANGS, "lang": i18n.lang()}


@app.put("/api/admin/settings")
def api_put_settings(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    allowed = {"ssh_host": str, "site_url": str, "notice": str, "default_home_quota_mb": int,
               "default_rootfs_mb": int, "default_mem_mb": int, "default_cpus": float, "default_proxy_port": int,
               "default_image": str, "brand_name": str, "host_mem_mb": int, "host_reserve_mb": int, "mem_burst_mb": int,
               "lang": str}
    vals = {}
    for k, typ in allowed.items():
        if k in body:
            vals[k] = typ(body[k]) if typ is not str else str(body[k]).strip()[:2000]
    if "default_image" in vals and not images.exists(vals["default_image"]):
        raise ValueError(tr('알 수 없는 이미지입니다.'))
    if "lang" in vals and vals["lang"] not in i18n.LANGS:
        raise ValueError(tr('지원하지 않는 언어입니다.'))
    if "brand_name" in vals and not (1 <= len(vals["brand_name"]) <= 20):
        raise ValueError(tr('사이트 이름은 1~20자로 입력하세요.'))
    if "site_url" in vals and not vals["site_url"].startswith(("http://", "https://")):
        raise ValueError(tr('사이트 주소는 http:// 또는 https:// 로 시작해야 합니다.'))
    if "host_mem_mb" in vals and not (vals["host_mem_mb"] == 0 or 1024 <= vals["host_mem_mb"] <= 4 * 1024 * 1024):
        raise ValueError(tr('호스트 메모리는 0(자동) 또는 1024MB 이상으로 입력하세요.'))
    if "host_reserve_mb" in vals and not (0 <= vals["host_reserve_mb"] <= 1024 * 1024):
        raise ValueError(tr('호스트 예약 메모리 값이 올바르지 않습니다.'))
    if "mem_burst_mb" in vals and not (0 <= vals["mem_burst_mb"] <= 8192):
        raise ValueError(tr('순간 허용량은 0~8192MB 사이로 입력하세요.'))
    burst_changed = "mem_burst_mb" in vals and vals["mem_burst_mb"] != db.get_settings().get("mem_burst_mb")
    db.set_settings(vals)
    config.apply_mem_settings(db.get_settings())
    if burst_changed:
        threading.Thread(target=docker_mgr.apply_mem_all, daemon=True).start()
    db.log_event("admin.settings", actor=s["username"], ip=client_ip(req), **vals)
    agentdoc.sync_async()
    return {"ok": True}


@app.post("/api/admin/settings/logo")
async def api_logo_upload(req: Request, s=Depends(require_admin)):
    """Raw image bytes in the body; Content-Type names the format."""
    data = b""
    async for chunk in req.stream():
        data += chunk
        if len(data) > brand.LOGO_MAX_BYTES:
            raise ValueError(tr('로고 파일은 {0}KB 이하여야 합니다.', brand.LOGO_MAX_BYTES // 1024))
    brand.save_logo(data, req.headers.get("content-type", ""))
    db.log_event("admin.logo_upload", actor=s["username"], ip=client_ip(req), bytes=len(data))
    return {"ok": True, "logo_url": brand.logo_url()}


@app.delete("/api/admin/settings/logo")
def api_logo_delete(req: Request, s=Depends(require_admin)):
    brand.clear_logo()
    db.log_event("admin.logo_reset", actor=s["username"], ip=client_ip(req))
    return {"ok": True}


# ---- admin: fail2ban (접속 차단) -------------------------------------------

@app.get("/api/admin/security")
def api_security(s=Depends(require_admin)):
    return fail2ban.status()


@app.put("/api/admin/security/jails/{jail}")
def api_security_toggle(jail: str, req: Request, body: dict = Body(...), s=Depends(require_admin)):
    on = bool(body.get("enabled"))
    fail2ban.set_enabled(jail, on)
    db.log_event("admin.security_toggle", actor=s["username"], ip=client_ip(req), jail=jail, enabled=on)
    return fail2ban.status()


@app.post("/api/admin/security/unban")
def api_security_unban(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    jail = str(body.get("jail", ""))
    ip = fail2ban.unban(jail, str(body.get("ip", "")))
    db.log_event("admin.security_unban", actor=s["username"], ip=client_ip(req), jail=jail, unbanned=ip)
    return fail2ban.status()


@app.post("/api/admin/security/whitelist")
def api_whitelist_add(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    ip = fail2ban.add_whitelist(str(body.get("ip", "")), str(body.get("note", "")))
    db.log_event("admin.security_whitelist_add", actor=s["username"], ip=client_ip(req), target=ip, note=body.get("note", ""))
    return fail2ban.status()


@app.post("/api/admin/security/whitelist/remove")
def api_whitelist_remove(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    ip = fail2ban.remove_whitelist(str(body.get("ip", "")))
    db.log_event("admin.security_whitelist_remove", actor=s["username"], ip=client_ip(req), target=ip)
    return fail2ban.status()


@app.post("/api/admin/security/blacklist")
def api_blacklist_add(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    ip = fail2ban.add_blacklist(str(body.get("ip", "")), str(body.get("note", "")))
    db.log_event("admin.security_blacklist_add", actor=s["username"], ip=client_ip(req), target=ip, note=body.get("note", ""))
    return fail2ban.status()


@app.post("/api/admin/security/blacklist/remove")
def api_blacklist_remove(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    ip = fail2ban.remove_blacklist(str(body.get("ip", "")))
    db.log_event("admin.security_blacklist_remove", actor=s["username"], ip=client_ip(req), target=ip)
    return fail2ban.status()


# ---- admin: first-run setup ----------------------------------------------

@app.get("/api/admin/setup")
def api_setup(req: Request, s=Depends(require_admin)):
    st = db.get_settings()
    return {"checks": setup.checks(req.url.scheme),
            "jobs": [j for j in images.job_list() if j["kind"] in ("build", "deploy")],
            "form": {"site_url": st["site_url"], "ssh_host": st["ssh_host"], "brand_name": brand.name(),
                     "default_password": auth.default_password()},
            "request": {"scheme": req.url.scheme, "host": req.headers.get("host", "")},
            "env": {"user_count": config.USER_COUNT, "port": config.LISTEN_PORT, "data_mount": str(config.DATA_MOUNT),
                    "cookie_mode": config.COOKIE_MODE, "upload_max_mb": config.IMAGE_UPLOAD_MAX_MB}}


@app.post("/api/admin/setup/fix")
def api_setup_fix(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    job = setup.run_fix(str(body.get("action", "")), s["username"])
    setup._fail_cache["t"] = 0
    return {"ok": True, "job": job}


@app.post("/api/admin/settings/default-password")
def api_default_password(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    pw = str(body.get("password", ""))
    if len(pw) < 6 or len(pw) > 64 or any(c in pw for c in ":\n\r"):
        raise ValueError(tr('기본 비밀번호는 6~64자, 콜론(:)·줄바꿈 없이 입력하세요.'))
    if pw in config.INSECURE_DEFAULT_PASSWORDS:
        raise ValueError(tr('너무 흔한 비밀번호입니다. 다른 값을 정하세요.'))
    moved = auth.set_default_password(pw)
    setup._fail_cache["t"] = 0
    db.log_event("admin.default_password", actor=s["username"], ip=client_ip(req), moved=moved)
    return {"ok": True, "moved": moved}


@app.post("/api/admin/settings/apply-defaults")
def api_apply_defaults(req: Request, s=Depends(require_admin)):
    """Copy default resource settings to accounts that have never been provisioned."""
    st = db.get_settings()
    n = 0
    for u in db.q("SELECT username FROM users WHERE role='user'"):
        if docker_mgr.get_container(u["username"]) is None:
            db.ex("UPDATE users SET home_quota_mb=?, rootfs_mb=?, mem_mb=?, cpus=?, image=? WHERE username=?",
                  (st["default_home_quota_mb"], st["default_rootfs_mb"], st["default_mem_mb"],
                   st["default_cpus"], st["default_image"], u["username"]))
            n += 1
    db.log_event("admin.apply_defaults", actor=s["username"], ip=client_ip(req), count=n)
    return {"ok": True, "updated": n}


# ---- admin: workspace images ---------------------------------------------

@app.get("/api/admin/images")
def api_images(s=Depends(require_admin)):
    return {"images": images.info(), "jobs": images.job_list(), "tools": images.TOOLS,
            "upload_max_mb": config.IMAGE_UPLOAD_MAX_MB}


@app.get("/api/admin/images/labels")
def api_image_labels(s=Depends(require_admin)):
    return {"labels": images.labels(), "tools": images.tools()}


@app.post("/api/admin/images")
def api_image_add(req: Request, body: dict = Body(...), s=Depends(require_admin)):
    """Register an image already on the host (source=tag) or pull one (source=pull)."""
    key, label, tool = str(body.get("key", "")).strip(), str(body.get("label", "")), str(body.get("tool", "claude"))
    src, ref = body.get("source"), str(body.get("ref", ""))
    if src == "tag":
        job = images.add_from_tag(key, label, tool, ref, s["username"])
    elif src == "pull":
        job = images.add_from_pull(key, label, tool, ref, s["username"])
    else:
        raise ValueError(tr('source 는 tag 또는 pull 이어야 합니다. 파일은 업로드 기능을 쓰세요.'))
    return {"ok": True, "job": job}


@app.post("/api/admin/images/upload")
async def api_image_upload(req: Request, key: str, label: str, tool: str = "claude", s=Depends(require_admin)):
    """Raw `docker save` archive in the request body (not multipart), streamed to disk."""
    images.validate_new(key, label, tool)
    size = int(req.headers.get("content-length") or 0)
    images.check_upload_space(size)
    limit = config.IMAGE_UPLOAD_MAX_MB * 1024 * 1024
    path = images.upload_path()
    got = 0
    try:
        with open(path, "wb") as f:
            async for chunk in req.stream():
                got += len(chunk)
                if got > limit:
                    raise ValueError(tr('파일이 너무 큽니다 (최대 {0}MB).', config.IMAGE_UPLOAD_MAX_MB))
                f.write(chunk)
        if got < 1024:
            raise ValueError(tr('빈 파일이거나 docker save 아카이브가 아닙니다.'))
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    job = images.add_from_upload(key, label, tool, path, s["username"])
    return {"ok": True, "job": job, "bytes": got}


@app.patch("/api/admin/images/{key}")
def api_image_update(key: str, req: Request, body: dict = Body(...), s=Depends(require_admin)):
    images.update(key, body.get("label"), body.get("tool"))
    db.log_event("admin.image_update", actor=s["username"], ip=client_ip(req), key=key,
                 **{k: body[k] for k in ("label", "tool") if k in body})
    agentdoc.sync_async()
    return {"ok": True}


@app.post("/api/admin/images/{key}/check")
def api_image_check(key: str, s=Depends(require_admin)):
    ok, msg = images.recheck(key)
    return {"ok": ok, "message": msg}


@app.delete("/api/admin/images/{key}")
def api_image_delete(key: str, req: Request, s=Depends(require_admin)):
    images.remove(key)
    db.log_event("admin.image_delete", actor=s["username"], ip=client_ip(req), key=key)
    return {"ok": True}


app.include_router(analytics.build_router(require_admin, client_ip))


# ---- fallthrough: unknown deployment paths --------------------------------

@app.get("/{rest:path}")
def not_found(rest: str):
    html = brand.apply(i18n.apply_page((config.STATIC_DIR / "notfound.html").read_text()))
    return HTMLResponse(html, status_code=404)
