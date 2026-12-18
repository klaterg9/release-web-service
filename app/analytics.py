"""Comparison analytics: KPIs per time window (release / practice period / custom range)."""
import time

from fastapi import APIRouter, Body, Depends, HTTPException, Request

from . import config, db
from .i18n import tr, tr_tree

DAY = 86400
STUDENT = "username LIKE 'user%'"

# key, label, group, unit, better ("up" / "down" / None), normalise per day
KPIS = [
    ("active_students", "활동 학생 수", "참여도", "count", "up", False),
    ("web_logins", "포털 로그인", "참여도", "count", "up", True),
    ("ssh_logins", "SSH 접속", "참여도", "count", "up", True),
    ("ssh_users", "SSH 접속 학생 수", "참여도", "count", "up", False),
    ("ssh_hours", "SSH 사용 시간", "참여도", "hours", "up", True),
    ("ssh_hours_per_student", "학생당 SSH 사용 시간", "참여도", "hours", "up", False),
    ("proxy_requests", "배포 요청 수", "배포", "count", "up", True),
    ("proxy_bytes", "배포 전송량", "배포", "bytes", "up", True),
    ("deployed_students", "배포 트래픽이 있는 학생", "배포", "count", "up", False),
    ("proxy_error_rate", "배포 5xx 비율", "배포", "pct", "down", False),
    ("proxy_changes", "배포 주소 추가/변경", "배포", "count", None, False),
    ("access_requests", "승인 요청", "운영", "count", None, False),
    ("approvals", "승인 처리", "운영", "count", None, False),
    ("resets", "인스턴스 초기화", "운영", "count", "down", False),
    ("admin_actions", "관리 작업 수", "운영", "count", "down", True),
    ("action_failures", "관리 작업 실패", "운영", "count", "down", False),
    ("login_failures", "포털 로그인 실패", "운영", "count", "down", False),
    ("ssh_failed", "SSH 인증 실패 (학생)", "운영", "count", "down", False),
    ("ssh_scans", "외부 SSH 스캔 시도 (봇)", "보안", "count", None, False),
    ("oom_kills", "메모리 초과(OOM)", "안정성", "count", "down", False),
    ("container_hours", "컨테이너 가동 시간", "리소스", "hours", None, True),
    ("host_cpu_avg", "호스트 CPU 평균", "리소스", "pct", "down", False),
    ("host_cpu_max", "호스트 CPU 최대", "리소스", "pct", "down", False),
    ("host_mem_avg", "호스트 메모리 평균", "리소스", "bytes", "down", False),
    ("host_mem_max", "호스트 메모리 최대", "리소스", "bytes", "down", False),
    ("peak_running", "최대 동시 실행 컨테이너", "리소스", "count", None, False),
    ("peak_ssh", "최대 동시 SSH 세션", "리소스", "count", None, False),
    ("container_cpu_avg", "컨테이너 CPU 평균", "리소스", "pct", None, False),
    ("container_mem_peak", "컨테이너 메모리 최대", "리소스", "bytes", None, False),
    ("home_used_avg", "학생당 홈 사용량", "리소스", "bytes", None, False),
]
KPI_META = [{"key": k, "label": l, "group": g, "unit": u, "better": b, "per_day": p} for k, l, g, u, b, p in KPIS]


def _n(sql, args=()):
    r = db.q1(sql, args)
    return (list(r.values())[0] if r else 0) or 0


def _rolled_until() -> int:
    """First timestamp whose samples are not yet folded into the hourly tables."""
    h = db.kv_get("rollup_hour")
    return (h + 3600) if h is not None else 0


def window_kpis(s: int, e: int) -> dict:
    ev = lambda cond, extra="": _n(f"SELECT COUNT(*) FROM events WHERE ts >= ? AND ts < ? AND {cond} {extra}", (s, e))
    k = {}
    k["web_logins"] = ev(f"type='auth.login' AND {STUDENT}")
    k["ssh_logins"] = ev("type='ssh.login'")
    k["ssh_users"] = _n("SELECT COUNT(DISTINCT username) FROM events WHERE ts >= ? AND ts < ? AND type='ssh.login'", (s, e))
    k["active_students"] = _n(f"SELECT COUNT(DISTINCT username) FROM events WHERE ts >= ? AND ts < ? "
                              f"AND type IN ('auth.login','ssh.login') AND {STUDENT}", (s, e))
    k["ssh_failed"] = _n("SELECT COALESCE(SUM(json_extract(detail,'$.count')),0) FROM events "
                         "WHERE ts >= ? AND ts < ? AND type='ssh.failed'", (s, e))
    k["ssh_scans"] = _n("SELECT COALESCE(SUM(json_extract(detail,'$.count')),0) FROM events "
                        "WHERE ts >= ? AND ts < ? AND type='ssh.scan'", (s, e))
    k["access_requests"] = ev("type='auth.access_request'")
    k["approvals"] = ev("type='admin.approve'")
    k["resets"] = ev("type='admin.reset'")
    k["admin_actions"] = ev("type LIKE 'admin.%' AND type NOT LIKE '%.failed' AND type != 'admin.export'")
    k["action_failures"] = ev("type LIKE 'admin.%.failed'")
    k["login_failures"] = ev("type='auth.login_failed'")
    k["oom_kills"] = ev("type='container.oom'")
    k["proxy_changes"] = ev("type LIKE 'proxy.%'")

    p = db.q1("SELECT COALESCE(SUM(requests),0) r, COALESCE(SUM(bytes),0) b, COALESCE(SUM(s5xx),0) e, "
              "COUNT(DISTINCT CASE WHEN requests > 0 THEN username END) u "
              "FROM proxy_hourly WHERE hour >= ? AND hour < ?", (s, e))
    k["proxy_requests"], k["proxy_bytes"], k["deployed_students"] = p["r"], p["b"], p["u"]
    k["proxy_error_rate"] = (p["e"] / p["r"] * 100) if p["r"] else 0

    # Resources: hourly rollups for completed hours, raw samples for the rest.
    cut = _rolled_until()
    ci = config.COLLECT_INTERVAL
    hh = db.q1("SELECT SUM(cpu_avg) cs, MAX(cpu_max) cm, SUM(mem_avg) ms, MAX(mem_max) mm, "
               "MAX(running_max) rm, MAX(ssh_max) sm, COUNT(*) n FROM metrics_host_hourly "
               "WHERE hour >= ? AND hour < ? AND hour < ?", (s, e, cut))
    hr = db.q1("SELECT SUM(cpu) cs, MAX(cpu) cm, SUM(mem_used) ms, MAX(mem_used) mm, MAX(running) rm, "
               "MAX(ssh_total) sm, COUNT(*) n FROM metrics_host WHERE ts >= ? AND ts < ? AND ts >= ?", (s, e, cut))
    per_hour = 3600 / ci
    w_h, w_r = (hh["n"] or 0) * per_hour, hr["n"] or 0
    tot = w_h + w_r
    k["host_cpu_avg"] = (((hh["cs"] or 0) * per_hour + (hr["cs"] or 0)) / tot) if tot else 0
    k["host_mem_avg"] = (((hh["ms"] or 0) * per_hour + (hr["ms"] or 0)) / tot) if tot else 0
    k["host_cpu_max"] = max(hh["cm"] or 0, hr["cm"] or 0)
    k["host_mem_max"] = max(hh["mm"] or 0, hr["mm"] or 0)
    k["peak_running"] = max(hh["rm"] or 0, hr["rm"] or 0)
    k["peak_ssh"] = max(hh["sm"] or 0, hr["sm"] or 0)

    ch = db.q1("SELECT SUM(cpu_avg * up_sec) cw, SUM(up_sec) up, SUM(ssh_sec) ss, MAX(mem_max) mm "
               "FROM metrics_container_hourly WHERE hour >= ? AND hour < ? AND hour < ?", (s, e, cut))
    cr = db.q1("SELECT SUM(cpu) * ? cw, COUNT(*) * ? up, SUM(ssh) * ? ss, MAX(mem) mm "
               "FROM metrics_container WHERE ts >= ? AND ts < ? AND ts >= ?", (ci, ci, ci, s, e, cut))
    up = (ch["up"] or 0) + (cr["up"] or 0)
    k["container_hours"] = up / 3600
    k["container_cpu_avg"] = (((ch["cw"] or 0) + (cr["cw"] or 0)) / up) if up else 0
    k["container_mem_peak"] = max(ch["mm"] or 0, cr["mm"] or 0)
    k["ssh_hours"] = ((ch["ss"] or 0) + (cr["ss"] or 0)) / 3600
    k["ssh_hours_per_student"] = k["ssh_hours"] / k["ssh_users"] if k["ssh_users"] else 0
    homes = db.q("SELECT username, MAX(home_used) h FROM ("
                 "SELECT username, home_used FROM metrics_container_hourly WHERE hour >= ? AND hour < ? "
                 "UNION ALL SELECT username, home_used FROM metrics_container WHERE ts >= ? AND ts < ?) "
                 "GROUP BY username", (s, e, s, e))
    k["home_used_avg"] = (sum(r["h"] or 0 for r in homes) / len(homes)) if homes else 0
    return k


def daily_series(s: int, e: int) -> list[dict]:
    """Per-day (RWS_TZ) activity between s and e (inclusive of partial days)."""
    TZO = config.tz_offset()   # local midnight of RWS_TZ
    first, last = (s + TZO) // DAY, (min(e, int(time.time())) - 1 + TZO) // DAY
    rows = {}
    for r in db.q(f"SELECT (ts+{TZO})/{DAY} d, type, COUNT(*) n, COUNT(DISTINCT username) u FROM events "
                  f"WHERE ts >= ? AND ts < ? AND type IN ('auth.login','ssh.login') AND {STUDENT} GROUP BY d, type", (s, e)):
        rows.setdefault(r["d"], {})[r["type"]] = r["n"]
    for r in db.q(f"SELECT (ts+{TZO})/{DAY} d, COUNT(DISTINCT username) u FROM events WHERE ts >= ? AND ts < ? "
                  f"AND type IN ('auth.login','ssh.login') AND {STUDENT} GROUP BY d", (s, e)):
        rows.setdefault(r["d"], {})["active"] = r["u"]
    for r in db.q(f"SELECT (hour+{TZO})/{DAY} d, SUM(requests) n FROM proxy_hourly WHERE hour >= ? AND hour < ? GROUP BY d", (s, e)):
        rows.setdefault(r["d"], {})["proxy"] = r["n"]
    out = []
    for d in range(first, last + 1):
        v = rows.get(d, {})
        out.append({"day": d * DAY - TZO, "web": v.get("auth.login", 0), "ssh": v.get("ssh.login", 0),
                    "proxy": v.get("proxy", 0), "active": v.get("active", 0)})
    return out


def ensure_app_release():
    """Register the running platform version as a release the first time it starts."""
    label = f"v{config.APP_VERSION}"
    if db.q1("SELECT 1 FROM releases WHERE label=?", (label,)):
        return
    first = not db.q1("SELECT 1 FROM releases")
    at = (_n("SELECT MIN(ts) FROM events") or db.now()) if first else db.now()
    db.ex("INSERT INTO releases(label, released_at, notes, source, created_at) VALUES(?,?,?,?,?)",
          (label, at, tr('플랫폼 배포 (자동 등록) — {0}', config.APP_RELEASE_NOTES) if not first else tr('플랫폼 배포 (자동 등록)'),
           "auto", db.now()))
    db.log_event("system.release", actor="system", version=label)


def build_router(require_admin, client_ip) -> APIRouter:
    r = APIRouter(prefix="/api/admin")

    def _ts(v, name):
        try:
            return int(v)
        except (TypeError, ValueError):
            raise ValueError(tr('{0} 값이 올바르지 않습니다.', name))

    # ---- releases ----
    @r.get("/releases")
    def list_releases(s=Depends(require_admin)):
        rows = db.q("SELECT * FROM releases ORDER BY released_at")
        for i, row in enumerate(rows):
            row["ends_at"] = rows[i + 1]["released_at"] if i + 1 < len(rows) else None
        return {"releases": rows, "current": f"v{config.APP_VERSION}"}

    @r.post("/releases")
    def add_release(req: Request, body: dict = Body(...), s=Depends(require_admin)):
        label = str(body.get("label", "")).strip()[:40]
        if not label:
            raise ValueError(tr('버전 이름을 입력하세요.'))
        if db.q1("SELECT 1 FROM releases WHERE label=?", (label,)):
            raise ValueError(tr('이미 등록된 버전입니다.'))
        at = _ts(body.get("released_at"), tr('배포 시각'))
        db.ex("INSERT INTO releases(label, released_at, notes, source, created_at) VALUES(?,?,?,'manual',?)",
              (label, at, str(body.get("notes", ""))[:500], db.now()))
        db.log_event("admin.release_add", actor=s["username"], ip=client_ip(req), label=label)
        return {"ok": True}

    @r.patch("/releases/{rid}")
    def update_release(rid: int, req: Request, body: dict = Body(...), s=Depends(require_admin)):
        if not db.q1("SELECT 1 FROM releases WHERE id=?", (rid,)):
            raise HTTPException(404)
        label = str(body.get("label", "")).strip()[:40]
        if not label:
            raise ValueError(tr('버전 이름을 입력하세요.'))
        if db.q1("SELECT 1 FROM releases WHERE label=? AND id != ?", (label, rid)):
            raise ValueError(tr('이미 등록된 버전입니다.'))
        db.ex("UPDATE releases SET label=?, released_at=?, notes=? WHERE id=?",
              (label, _ts(body.get("released_at"), tr('배포 시각')), str(body.get("notes", ""))[:500], rid))
        db.log_event("admin.release_update", actor=s["username"], ip=client_ip(req), label=label)
        return {"ok": True}

    @r.delete("/releases/{rid}")
    def delete_release(rid: int, req: Request, s=Depends(require_admin)):
        row = db.q1("SELECT * FROM releases WHERE id=?", (rid,))
        if not row:
            raise HTTPException(404)
        db.ex("DELETE FROM releases WHERE id=?", (rid,))
        db.log_event("admin.release_delete", actor=s["username"], ip=client_ip(req), label=row["label"])
        return {"ok": True}

    # ---- practice periods ----
    @r.get("/periods")
    def list_periods(s=Depends(require_admin)):
        return {"periods": db.q("SELECT * FROM periods ORDER BY start_ts")}

    def _period_body(body):
        label = str(body.get("label", "")).strip()[:60]
        if not label:
            raise ValueError(tr('기간 이름을 입력하세요.'))
        st, en = _ts(body.get("start_ts"), tr('시작일')), _ts(body.get("end_ts"), tr('종료일'))
        if en <= st:
            raise ValueError(tr('종료일은 시작일보다 뒤여야 합니다.'))
        return label, st, en, str(body.get("notes", ""))[:500]

    @r.post("/periods")
    def add_period(req: Request, body: dict = Body(...), s=Depends(require_admin)):
        label, st, en, notes = _period_body(body)
        db.ex("INSERT INTO periods(label, start_ts, end_ts, notes, created_at) VALUES(?,?,?,?,?)",
              (label, st, en, notes, db.now()))
        db.log_event("admin.period_add", actor=s["username"], ip=client_ip(req), label=label)
        return {"ok": True}

    @r.patch("/periods/{pid}")
    def update_period(pid: int, req: Request, body: dict = Body(...), s=Depends(require_admin)):
        if not db.q1("SELECT 1 FROM periods WHERE id=?", (pid,)):
            raise HTTPException(404)
        label, st, en, notes = _period_body(body)
        db.ex("UPDATE periods SET label=?, start_ts=?, end_ts=?, notes=? WHERE id=?", (label, st, en, notes, pid))
        db.log_event("admin.period_update", actor=s["username"], ip=client_ip(req), label=label)
        return {"ok": True}

    @r.delete("/periods/{pid}")
    def delete_period(pid: int, req: Request, s=Depends(require_admin)):
        row = db.q1("SELECT * FROM periods WHERE id=?", (pid,))
        if not row:
            raise HTTPException(404)
        db.ex("DELETE FROM periods WHERE id=?", (pid,))
        db.log_event("admin.period_delete", actor=s["username"], ip=client_ip(req), label=row["label"])
        return {"ok": True}

    # ---- comparison ----
    @r.post("/compare")
    def compare(body: dict = Body(...), s=Depends(require_admin)):
        windows = body.get("windows") or []
        if not 1 <= len(windows) <= 6:
            raise ValueError(tr('비교할 구간을 1~6개 선택하세요.'))
        now = db.now()
        out = []
        for w in windows:
            st, en = _ts(w.get("start"), tr('시작')), _ts(w.get("end"), tr('종료'))
            en = min(en, now)
            if en <= st:
                raise ValueError(tr('‘{0}’ 구간에 아직 데이터가 없습니다 (시작이 미래이거나 길이가 0).', w.get('label', '')))
            kpis = window_kpis(st, en)
            days = (en - st) / DAY
            out.append({"label": str(w.get("label", ""))[:60], "start": st, "end": en, "days": days,
                        "kpis": kpis, "daily": daily_series(st, en)})
        return {"meta": tr_tree(KPI_META), "windows": out}

    @r.get("/timeline")
    def timeline(s=Depends(require_admin)):
        first = _n("SELECT MIN(ts) FROM events") or db.now()
        TZO = config.tz_offset()
        start = (first + TZO) // DAY * DAY - TZO
        return {"daily": daily_series(start, db.now() + 1),
                "releases": db.q("SELECT id, label, released_at FROM releases ORDER BY released_at"),
                "periods": db.q("SELECT id, label, start_ts, end_ts FROM periods ORDER BY start_ts"),
                "tz": config.TZ, "tz_offset": TZO}

    return r
