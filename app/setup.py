"""First-run setup and health checklist for the admin console (관리 콘솔 › 초기 설정).

Everything that can be done once the control plane is running is checked here, and most of
it can be fixed from the page: building the workspace images, installing the nginx / systemd
files, enabling the Codex update timer, and the site address, SSH host, default password and
external SSH ports (in the settings and SSH port pages). What has to happen before the portal
can start (Docker, nginx, the XFS data volume, DNS, TLS, router port forwarding) is described
in docs/install.ko.md and done by scripts/install.sh.
"""
import os
import shutil
import subprocess
from urllib.parse import urlparse

from . import auth, brand, config, db, docker_mgr, images, portcheck
from .i18n import tr

DOC = "docs/install.ko.md"   # translated: docs/install.en.md
RENDER = config.BASE_DIR / "scripts" / "render-deploy.sh"


def _sh(cmd, timeout=30):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return r.returncode, (r.stdout + r.stderr).strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, str(e)


def _item(id_, group, title, status, detail, fix=None, link=None, doc=None):
    return {"id": id_, "group": group, "title": title, "status": status, "detail": detail,
            "fix": fix, "link": link, "doc": f"{tr(DOC)}#{doc}" if doc else None}


def checks(req_scheme: str = "") -> list[dict]:
    out = []
    st = db.get_settings()

    # ---- server ----------------------------------------------------------
    try:
        v = docker_mgr.client().version()
        out.append(_item("docker", "server", "Docker", "ok", tr('Docker {0} 연결됨', v.get('Version', '?'))))
        docker_ok = True
    except Exception as e:
        out.append(_item("docker", "server", "Docker", "fail", tr('Docker 데몬에 연결할 수 없습니다: {0}', e), doc=tr('1-서버-준비')))
        docker_ok = False

    code, mnt = _sh(["findmnt", "-no", "FSTYPE,OPTIONS", "--target", str(config.DATA_MOUNT)])
    fstype, _, opts = mnt.partition(" ")
    free_gb = shutil.disk_usage(config.DATA_MOUNT).free / 2**30 if config.DATA_MOUNT.exists() else 0
    if code != 0 or fstype != "xfs":
        out.append(_item("volume", "server", tr('데이터 볼륨'), "fail",
                         tr('{0} 이 XFS 가 아닙니다 ({1}). 학생 홈 용량 제한이 동작하지 않습니다.', config.DATA_MOUNT, fstype or tr('없음')),
                         doc=tr('2-데이터-볼륨-xfs')))
    elif not any(o in opts.split(",") for o in ("prjquota", "pquota")):
        out.append(_item("volume", "server", tr('데이터 볼륨'), "fail",
                         tr('{0} 이 prjquota 옵션 없이 마운트되어 있습니다.', config.DATA_MOUNT), doc=tr('2-데이터-볼륨-xfs')))
    else:
        out.append(_item("volume", "server", tr('데이터 볼륨'), "ok" if free_gb > 5 else "warn",
                         tr('XFS + prjquota, 여유 {0:.1f}GB', free_gb) + ("" if free_gb > 5 else tr(' (5GB 미만)'))))

    if docker_ok:
        root = docker_mgr.client().info().get("DockerRootDir", "")
        on_vol = root.startswith(str(config.DATA_MOUNT) + "/")
        out.append(_item("docker_root", "server", tr('Docker 데이터 위치'), "ok" if on_vol else "fail",
                         f"{root}" + ("" if on_vol else tr(' — {0} 아래가 아니면 계정별 시스템 영역 한도(storage_opt)가 동작하지 않습니다.', config.DATA_MOUNT)),
                         doc=tr('3-docker-데이터-위치')))

    missing = [k for k, im in config.BUILTIN_IMAGES.items() if docker_ok and not images.docker_info(im["ref"])]
    if not docker_ok:
        out.append(_item("images", "server", tr('기본 워크스페이스 이미지'), "fail", tr('Docker 연결 후 확인할 수 있습니다.')))
    elif missing:
        out.append(_item("images", "server", tr('기본 워크스페이스 이미지'), "fail",
                         tr('없는 이미지: {0}. 빌드에 10분 정도 걸립니다.', ', '.join(config.BUILTIN_IMAGES[k]['ref'] for k in missing)),
                         fix={"action": "build_images", "label": tr('이미지 빌드')}))
    else:
        out.append(_item("images", "server", tr('기본 워크스페이스 이미지'), "ok",
                         ", ".join(im["ref"] for im in config.BUILTIN_IMAGES.values()) + tr(' 있음'),
                         fix={"action": "build_images", "label": tr('다시 빌드'), "secondary": True}))

    code, msg = _sh([str(RENDER), "--check"])
    out.append(_item("deploy", "server", tr('nginx · systemd 설정'), "ok" if code == 0 else "warn",
                     tr('설치된 설정이 현재 .env 와 템플릿과 같습니다.') if code == 0 else
                     tr('설치된 nginx/systemd 파일이 현재 템플릿과 다릅니다 (포트·업로드 한도·HTTPS 처리 등). 적용하면 nginx 를 검사한 뒤 다시 읽습니다. 실패하면 이전 파일로 되돌립니다.'),
                     fix=None if code == 0 else {"action": "install_deploy", "label": tr('설정 적용')}))

    code, enabled = _sh(["systemctl", "is-enabled", "rws-codex-update.timer"])
    out.append(_item("timer", "server", tr('Codex 이미지 자동 업데이트'), "ok" if enabled == "enabled" else "warn",
                     tr('매일 04:30 새 Codex CLI 확인') if enabled == "enabled" else tr('타이머가 꺼져 있습니다 (선택 사항).'),
                     fix=None if enabled == "enabled" else {"action": "enable_timer", "label": tr('켜기')}))

    code, _ = _sh(["iptables", "-C", docker_mgr.FIREWALL_RULES[1][0]] + docker_mgr.FIREWALL_RULES[1][1])
    out.append(_item("firewall", "server", tr('학생 컨테이너 격리 (iptables)'), "ok" if code == 0 else "warn",
                     tr('컨테이너 → 호스트·사설망 신규 연결 차단 적용됨') if code == 0 else
                     tr('차단 규칙이 없습니다. 제어 서버를 재시작하면 다시 적용됩니다 (Docker 재시작 후 사라질 수 있음).'),
                     fix=None if code == 0 else {"action": "firewall", "label": tr('지금 적용')}))

    # ---- address ---------------------------------------------------------
    site = urlparse(st["site_url"])
    if site.hostname in (None, "localhost", "127.0.0.1"):
        out.append(_item("site_url", "address", tr('사이트 주소'), "fail",
                         tr('아직 {0} 입니다. 학생에게 안내되는 배포 URL 의 기준이 됩니다.', st['site_url']), link="#setupForm",
                         doc=tr('4-도메인과-https')))
    else:
        out.append(_item("site_url", "address", tr('사이트 주소'), "ok", st["site_url"], link="#setupForm"))
    if req_scheme:
        if site.scheme == "https" and req_scheme != "https":
            out.append(_item("https", "address", "HTTPS", "warn",
                             tr('사이트 주소는 https 인데 지금 접속은 http 입니다. TLS 를 설정했는지, 게이트웨이가 X-Forwarded-Proto 를 보내는지 확인하세요.'),
                             doc=tr('4-도메인과-https')))
        elif req_scheme == "https":
            out.append(_item("https", "address", "HTTPS", "ok", tr('https 로 접속 중 (로그인 쿠키에 Secure 적용)')))
        else:
            out.append(_item("https", "address", "HTTPS", "warn",
                             tr('http 로 접속 중입니다. 학교·사내망 안에서만 쓰면 괜찮지만, 외부에 공개하면 비밀번호가 암호화되지 않습니다.'),
                             doc=tr('4-도메인과-https')))
    if not st["ssh_host"] or st["ssh_host"] in ("localhost", "127.0.0.1"):
        out.append(_item("ssh_host", "address", tr('SSH 접속 호스트'), "fail", tr('학생에게 안내할 SSH 호스트를 입력하세요.'), link="#setupForm"))
    else:
        out.append(_item("ssh_host", "address", tr('SSH 접속 호스트'), "ok", st["ssh_host"], link="#setupForm"))

    # ---- accounts --------------------------------------------------------
    pw = auth.default_password()
    out.append(_item("default_pw", "accounts", tr('학생 기본 비밀번호'),
                     "warn" if pw in config.INSECURE_DEFAULT_PASSWORDS or len(pw) < 6 else "ok",
                     tr('예시값 그대로이거나 너무 짧습니다. 바꾸세요.') if pw in config.INSECURE_DEFAULT_PASSWORDS or len(pw) < 6
                     else tr('설정됨 (첫 로그인 때 학생이 바꿈)'), link="#setupForm"))
    out.append(_item("brand", "accounts", tr('사이트 이름 · 로고'), "info",
                     f"{brand.name()}" + (tr(' · 로고 있음') if brand.logo_url() else tr(' · 기본 로고')), link="/admin/settings"))

    # ---- ssh ports -------------------------------------------------------
    users = db.q("SELECT username, ssh_port, ssh_public_port FROM users WHERE role='user' ORDER BY username")
    unset = [u["username"] for u in users if not u["ssh_public_port"]]
    res = portcheck.last_results()
    bad = [n for n, r in res.items() if r.get("status") in ("unreachable", "mismatch")]
    first, last = (users[0]["ssh_port"], users[-1]["ssh_port"]) if users else (0, 0)
    if unset:
        out.append(_item("ssh_public", "ssh", tr('외부 SSH 포트'), "warn",
                         tr('{0}개 계정에 외부 포트가 없습니다. 공유기·게이트웨이 없이 서버에 직접 접속한다면 외부 포트 = 내부 포트({1}~{2})로 일괄 지정하세요.', len(unset), first, last),
                         fix={"action": "ssh_public_same", "label": tr('내부 포트와 같게 지정')}, link="/admin/ports",
                         doc=tr('5-포트포워딩과-방화벽')))
    else:
        out.append(_item("ssh_public", "ssh", tr('외부 SSH 포트'), "ok", tr('{0}개 계정 모두 지정됨', len(users)), link="/admin/ports"))
    if not res:
        out.append(_item("ssh_reach", "ssh", tr('SSH 포워딩 점검'), "warn",
                         tr('아직 점검하지 않았습니다. SSH 포트 메뉴에서 ‘전체 점검’을 실행하세요.'), link="/admin/ports",
                         doc=tr('5-포트포워딩과-방화벽')))
    else:
        out.append(_item("ssh_reach", "ssh", tr('SSH 포워딩 점검'), "ok" if not bad else "fail",
                         tr('마지막 점검에서 모두 정상') if not bad else tr('문제 있는 계정: {0}', ', '.join(sorted(bad))),
                         link="/admin/ports", doc=tr('5-포트포워딩과-방화벽')))
    out.append(_item("ports_open", "ssh", tr('열어야 하는 포트'), "info",
                     tr('웹 80/443, SSH {0}~{1} (내부 포트, 포워딩 대상). 서버 방화벽·클라우드 보안 그룹·공유기에서 여세요.', first, last),
                     doc=tr('5-포트포워딩과-방화벽')))
    return out


_fail_cache = {"t": 0.0, "n": 0}


def fail_count() -> int:
    """Number of failing checks, cached for a minute (shown on the instances page)."""
    import time
    if time.time() - _fail_cache["t"] > 60:
        try:
            _fail_cache["n"] = sum(c["status"] == "fail" for c in checks())
        except Exception:
            _fail_cache["n"] = 0
        _fail_cache["t"] = time.time()
    return _fail_cache["n"]


# ---- fixes ------------------------------------------------------------------

def _build_images(progress):
    env_args = []
    for arg, env in (("APT_MIRROR", "RWS_APT_MIRROR"), ("TZ", "RWS_TZ")):
        if os.environ.get(env) is not None:
            env_args += ["--build-arg", f"{arg}={os.environ[env]}"]
    env_args += ["--build-arg", f"BRAND={brand.name()}"]
    log = config.APP_DATA / "image-build.log"
    for target in ("basic", "codex"):
        ref = config.BUILTIN_IMAGES[target]["ref"]
        progress(tr('{0} 빌드 중 (몇 분 걸립니다, 로그 {1})', ref, log))
        with open(log, "a") as f:
            r = subprocess.run(["docker", "build", "--target", target, "-t", ref, *env_args,
                                str(config.BASE_DIR / "workspace")], stdout=f, stderr=subprocess.STDOUT, timeout=3600)
        if r.returncode != 0:
            tail = log.read_text(errors="replace").strip().splitlines()[-15:]
            raise images.ImageError(tr('{0} 빌드 실패:\n', ref) + "\n".join(tail))
        progress(tr('{0} 검사 중', ref))
        ok, msg = images.check(ref)
        if not ok:
            raise images.ImageError(tr('{0} 검사 실패: {1}', ref, msg))


def _install_deploy(progress):
    progress(tr('nginx · systemd 설정 적용 중'))
    code, msg = _sh([str(RENDER), "--install"], timeout=120)
    if code != 0:
        raise images.ImageError(tr('적용 실패 (이전 설정 유지):\n') + msg[-800:])


def run_fix(action: str, actor: str):
    if action == "build_images":
        return images.start_job("build", "workspace", _build_images, actor, "admin.setup_build_images")
    if action == "install_deploy":
        return images.start_job("deploy", "nginx", _install_deploy, actor, "admin.setup_install_deploy")
    if action == "enable_timer":
        code, msg = _sh(["systemctl", "enable", "--now", "rws-codex-update.timer"])
        if code != 0:
            raise ValueError(tr('타이머를 켜지 못했습니다: ') + msg[-300:])
        db.log_event("admin.setup_enable_timer", actor=actor)
        return None
    if action == "firewall":
        docker_mgr.ensure_firewall()
        db.log_event("admin.setup_firewall", actor=actor)
        return None
    if action == "ssh_public_same":
        n = 0
        for u in db.q("SELECT username, ssh_port FROM users WHERE role='user' AND ssh_public_port IS NULL"):
            if not db.q1("SELECT 1 FROM users WHERE ssh_public_port=?", (u["ssh_port"],)):
                db.ex("UPDATE users SET ssh_public_port=? WHERE username=?", (u["ssh_port"], u["username"]))
                n += 1
        db.log_event("admin.setup_ssh_public_same", actor=actor, count=n)
        return None
    raise ValueError(tr('알 수 없는 작업입니다.'))
