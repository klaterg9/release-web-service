"""Workspace image registry: which Docker images admins can assign to accounts.

Images are added from the admin console in three ways, each run as a background job:
  tag     an image already on this host (e.g. built with `docker build -t my:tag`)
  pull    pulled from a registry (`ghcr.io/org/img:tag`; private ones need `docker login` as root)
  upload  a `docker save` archive (.tar / .tar.gz) uploaded through the console

Before an image can be used it must pass check(): RWS drives the container from outside
(account creation by the entrypoint, chpasswd, sshd_config hardening, tmux autostart), so an
image has to follow the workspace contract in workspace/Dockerfile + entrypoint.sh. The easiest
way is to build on top of it: `FROM rws-workspace:basic`.
"""
import logging
import re
import secrets
import shutil
import subprocess
import threading
import time
from pathlib import Path

from docker.errors import APIError, ImageNotFound, NotFound

from . import config, db
from .i18n import tr, tr_tree

log = logging.getLogger("rws.images")

KEY_RE = re.compile(r"^[a-z][a-z0-9-]{1,23}$")
REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$")
TOOLS = {"codex": "Codex", "claude": "Claude Code"}
UPLOAD_DIR = config.APP_DATA / "uploads"
CUSTOM_REPO = "rws-custom"          # pulled / uploaded images are tagged rws-custom:<key>
CHECK_USER, CHECK_UID = "rwscheck", 2999

jobs: dict[str, dict] = {}          # job id -> {kind, key, status, message, started, finished}
_jobs_lock = threading.Lock()
_key_locks: set[str] = set()        # keys with a job in flight


class ImageError(ValueError):
    pass


def _client():
    from .docker_mgr import client   # late import: docker_mgr imports this module
    return client()


# ---- registry -------------------------------------------------------------

def seed():
    t = db.now()
    for key, im in config.BUILTIN_IMAGES.items():
        db.ex("INSERT OR IGNORE INTO images(key, label, ref, tool, source, builtin, created_at) "
              "VALUES(?, ?, ?, ?, 'builtin', 1, ?)", (key, im["label"], im["ref"], im["tool"], t))


def all_rows() -> list[dict]:
    rows = db.q("SELECT * FROM images ORDER BY builtin DESC, created_at, key")
    for r in rows:   # built-in labels are stored in Korean; show them in the UI language unless renamed
        if r["builtin"]:
            r["label"] = tr_tree(r["label"])
    return rows


def get(key: str):
    return db.q1("SELECT * FROM images WHERE key=?", (key,))


def exists(key: str) -> bool:
    return get(key) is not None


def labels() -> dict[str, str]:
    return {r["key"]: r["label"] for r in all_rows()}


def tools() -> dict[str, str]:
    return {r["key"]: r["tool"] for r in all_rows()}


def tool(key: str) -> str:
    r = get(key)
    return r["tool"] if r else "claude"


def ref(key: str) -> str:
    r = get(key) or get("codex") or get("basic")
    if not r:
        raise ImageError(tr('등록된 워크스페이스 이미지가 없습니다.'))
    return r["ref"]


def ref_map() -> dict[str, str]:
    """docker ref -> key, for naming the image a container actually runs (built-ins win)."""
    out = {}
    for r in all_rows():               # ordered builtin first
        out.setdefault(r["ref"], r["key"])
    return out


def _ensure_unregistered(image_ref: str):
    r = db.q1("SELECT key FROM images WHERE ref=?", (image_ref,))
    if r:
        raise ImageError(tr("이미 '{0}' 로 등록된 이미지입니다: {1}", r['key'], image_ref))


def usage(key: str) -> dict:
    users = [r["username"] for r in db.q("SELECT username FROM users WHERE role='user' AND image=?", (key,))]
    return {"users": users, "is_default": db.get_settings().get("default_image") == key}


def docker_info(image_ref: str) -> dict:
    try:
        img = _client().images.get(image_ref)
        return {"id": img.short_id, "created": img.attrs.get("Created"), "size": img.attrs.get("Size"),
                "arch": img.attrs.get("Architecture")}
    except (ImageNotFound, NotFound):
        return {}


def info() -> list[dict]:
    out = []
    for r in all_rows():
        out.append({**r, "docker": docker_info(r["ref"]), **usage(r["key"])})
    return out


def validate_new(key: str, label: str, tool_: str):
    if not KEY_RE.match(key or ""):
        raise ImageError(tr('키는 영문 소문자로 시작하는 2~24자의 소문자·숫자·하이픈이어야 합니다. 예: web-dev'))
    if exists(key) or key in _key_locks:
        raise ImageError(tr('이미 있는 키입니다: {0}', key))
    if not (label or "").strip() or len(label) > 40:
        raise ImageError(tr('표시 이름은 1~40자로 입력하세요.'))
    if tool_ not in TOOLS:
        raise ImageError(tr('AI 도구는 codex 또는 claude 중 하나입니다.'))


def update(key: str, label=None, tool_=None):
    r = get(key)
    if not r:
        raise ImageError(tr('없는 이미지입니다.'))
    if label is not None:
        label = str(label).strip()
        if not label or len(label) > 40:
            raise ImageError(tr('표시 이름은 1~40자로 입력하세요.'))
        db.ex("UPDATE images SET label=? WHERE key=?", (label, key))
    if tool_ is not None:
        if tool_ not in TOOLS:
            raise ImageError(tr('AI 도구는 codex 또는 claude 중 하나입니다.'))
        db.ex("UPDATE images SET tool=? WHERE key=?", (tool_, key))


def remove(key: str, delete_docker_image: bool = True):
    r = get(key)
    if not r:
        raise ImageError(tr('없는 이미지입니다.'))
    if r["builtin"]:
        raise ImageError(tr('기본 제공 이미지는 삭제할 수 없습니다.'))
    u = usage(key)
    if u["is_default"]:
        raise ImageError(tr('새 계정의 기본 이미지로 설정되어 있습니다. 설정에서 기본 이미지를 바꾼 뒤 삭제하세요.'))
    if u["users"]:
        raise ImageError(tr('이 이미지를 쓰는 계정이 있습니다: {0}. 먼저 다른 이미지로 바꾸세요.', ', '.join(u['users'])))
    running = [c.name for c in _client().containers.list(all=True, filters={"label": "rws=1"})
               if c.attrs.get("Config", {}).get("Image") == r["ref"]]
    if running:
        raise ImageError(tr('이 이미지로 만들어진 컨테이너가 남아 있습니다: {0}', ', '.join(running)))
    db.ex("DELETE FROM images WHERE key=?", (key,))
    # Only remove docker images RWS created itself; a 'tag' image belongs to whoever built it.
    if delete_docker_image and r["ref"].startswith(CUSTOM_REPO + ":"):
        try:
            _client().images.remove(r["ref"])
        except (ImageNotFound, NotFound):
            pass
        except APIError as e:
            log.warning("could not remove %s: %s", r["ref"], e)


# ---- contract check -------------------------------------------------------

def check(image_ref: str, timeout: int = 40) -> tuple[bool, str]:
    """Start a throwaway container the way docker_mgr does and confirm the workspace contract."""
    c = _client()
    try:
        img = c.images.get(image_ref)
    except (ImageNotFound, NotFound):
        return False, tr('이 서버에 이미지가 없습니다: {0}', image_ref)
    host_arch = c.info().get("Architecture", "")
    arch = img.attrs.get("Architecture", "")
    if arch and host_arch and {"x86_64": "amd64", "aarch64": "arm64"}.get(host_arch, host_arch) != arch:
        return False, tr('아키텍처가 맞지 않습니다 (이미지 {0}, 서버 {1}).', arch, host_arch)
    name = f"rwscheck-{secrets.token_hex(4)}"
    cont = None
    try:
        cont = c.containers.run(
            image_ref, name=name, detach=True, network_mode="none",
            environment={"RWS_USER": CHECK_USER, "RWS_UID": str(CHECK_UID), "TZ": config.TZ,
                         "GWS_USER": CHECK_USER, "GWS_UID": str(CHECK_UID)},
            tmpfs={"/etc/ssh/rws_keys": "", "/etc/ssh/gws_keys": "", f"/home/{CHECK_USER}": ""},
            mem_limit="512m", pids_limit=256, init=True, cap_drop=config.WORKSPACE_CAP_DROP,
            labels={"rws.check": "1"})
        deadline = time.time() + timeout
        while True:
            cont.reload()
            if cont.status != "running":
                logs = cont.logs(tail=15).decode(errors="replace").strip()
                return False, tr('컨테이너가 바로 종료되었습니다 (상태 {0}). 로그: {1}', cont.status, logs[-600:] or tr('(없음)'))
            r = cont.exec_run(["sh", "-c", "pgrep -x sshd >/dev/null"])
            if r.exit_code == 0:
                break
            if time.time() > deadline:
                return False, tr('{0}초 안에 sshd 가 실행되지 않았습니다. 엔트리포인트가 마지막에 sshd -D 를 실행해야 합니다.', timeout)
            time.sleep(1)
        probes = {
            tr('계정 생성 (RWS_USER/RWS_UID)'): f"id -u {CHECK_USER} | grep -qx {CHECK_UID}",
            "bash": "command -v bash",
            "chpasswd": "command -v chpasswd",
            "sudo": "command -v sudo",
            tr('tmux (앱 자동 실행)'): "command -v tmux",
            tr('python3 (AI 환경 설명 갱신)'): "command -v python3",
            "sed·mktemp·cmp": "command -v sed && command -v mktemp && command -v cmp",
            "/etc/ssh/sshd_config": "test -f /etc/ssh/sshd_config",
            tr('호스트 키 (/etc/ssh/rws_keys)'): "test -f /etc/ssh/rws_keys/ssh_host_ed25519_key"
                                            " || test -f /etc/ssh/gws_keys/ssh_host_ed25519_key",
        }
        missing = [label for label, cmd in probes.items()
                   if cont.exec_run(["sh", "-c", cmd + " >/dev/null 2>&1"]).exit_code != 0]
        if missing:
            return False, tr('필수 조건이 빠졌습니다: ') + ", ".join(missing)
        # The exact sshd hardening the portal applies on every start (sshd -t, reload via pid file).
        from .docker_mgr import _HARDEN_SCRIPT
        r = cont.exec_run(["sh", "-c", _HARDEN_SCRIPT, "sh", CHECK_USER])
        if r.exit_code != 0:
            out = r.output.decode(errors="replace").strip()[-400:]
            return False, tr('SSH 보안 설정을 적용하지 못했습니다 (sshd -t 또는 /run/sshd.pid): {0}', out or 'exit ' + str(r.exit_code))
        time.sleep(1)
        cont.reload()
        if cont.status != "running" or cont.exec_run(["sh", "-c", "pgrep -x sshd >/dev/null"]).exit_code != 0:
            return False, tr('SSH 설정을 다시 읽은 뒤 sshd 가 종료되었습니다.')
        return True, tr('검사 통과')
    except APIError as e:
        return False, tr('컨테이너를 시작하지 못했습니다: {0}', e.explanation or e)
    finally:
        if cont is not None:
            try:
                cont.remove(force=True)
            except Exception:
                log.warning("could not remove check container %s", name)


def recheck(key: str) -> tuple[bool, str]:
    r = get(key)
    if not r:
        raise ImageError(tr('없는 이미지입니다.'))
    ok, msg = check(r["ref"])
    db.ex("UPDATE images SET checked_at=?, check_ok=?, check_msg=? WHERE key=?", (db.now(), int(ok), msg, key))
    return ok, msg


# ---- background jobs ------------------------------------------------------

def start_job(kind: str, key: str, fn, actor: str, event: str = "admin.image_add"):
    """Run fn(progress) in a thread; the console polls job_list(). One job per key at a time."""
    jid = secrets.token_hex(6)
    with _jobs_lock:
        if key in _key_locks and kind in ("build", "deploy"):
            raise ImageError(tr('같은 작업이 이미 진행 중입니다.'))
        _key_locks.add(key)
        jobs[jid] = {"id": jid, "kind": kind, "key": key, "status": "running", "message": tr('시작하는 중'),
                     "started": db.now(), "finished": None}
        # keep the list short: finished jobs older than a day go
        for old in [j for j, v in jobs.items() if v["finished"] and v["finished"] < db.now() - 86400]:
            jobs.pop(old, None)

    def progress(msg):
        jobs[jid]["message"] = msg

    def run():
        try:
            fn(progress)
            jobs[jid].update(status="done", message=tr('등록했습니다') if event == "admin.image_add" else tr('완료했습니다'))
            db.log_event(event, actor=actor, key=key, source=kind)
        except Exception as e:
            log.exception("image job %s (%s %s) failed", jid, kind, key)
            jobs[jid].update(status="failed", message=str(e)[:800])
            db.log_event(event + ".failed", actor=actor, key=key, source=kind, error=str(e)[:300])
        finally:
            jobs[jid]["finished"] = db.now()
            with _jobs_lock:
                _key_locks.discard(key)

    threading.Thread(target=run, name=f"rws-image-{kind}-{key}", daemon=True).start()
    return jobs[jid]


def _register(key, label, tool_, image_ref, source, progress):
    progress(tr('필수 조건 검사 중 (테스트 컨테이너 실행)'))
    ok, msg = check(image_ref)
    if not ok:
        raise ImageError(tr('검사 실패: ') + msg)
    db.ex("INSERT INTO images(key, label, ref, tool, source, builtin, created_at, checked_at, check_ok, check_msg) "
          "VALUES(?, ?, ?, ?, ?, 0, ?, ?, 1, ?)", (key, label.strip(), image_ref, tool_, source, db.now(), db.now(), msg))


def add_from_tag(key, label, tool_, image_ref, actor):
    validate_new(key, label, tool_)
    image_ref = (image_ref or "").strip()
    if not REF_RE.match(image_ref):
        raise ImageError(tr('Docker 이미지 이름 형식이 올바르지 않습니다. 예: my-workspace:latest'))
    if not docker_info(image_ref):
        raise ImageError(tr('이 서버에 없는 이미지입니다: {0} (`sudo docker images` 로 확인)', image_ref))
    _ensure_unregistered(image_ref)
    return start_job("tag", key, lambda p: _register(key, label, tool_, image_ref, "tag", p), actor)


def add_from_pull(key, label, tool_, image_ref, actor):
    validate_new(key, label, tool_)
    image_ref = (image_ref or "").strip()
    if not REF_RE.match(image_ref):
        raise ImageError(tr('이미지 주소 형식이 올바르지 않습니다. 예: ghcr.io/org/workspace:1.0'))

    def work(progress):
        progress(tr('{0} 받는 중 (용량에 따라 몇 분 걸립니다)', image_ref))
        last = image_ref.split("/")[-1]
        if "@" in last:                     # pinned by digest: repo@sha256:...
            repo, tag = image_ref, None
        elif ":" in last:
            repo, _, tag = image_ref.rpartition(":")
        else:
            repo, tag = image_ref, "latest"
        had_before = bool(docker_info(image_ref))
        try:
            img = _client().images.pull(repo, tag=tag)
        except (APIError, NotFound) as e:
            raise ImageError(tr('pull 실패: {0}', getattr(e, 'explanation', None) or e))
        local = f"{CUSTOM_REPO}:{key}"
        img.tag(CUSTOM_REPO, key)
        if not had_before and tag:
            # keep only RWS's own name, so deleting the entry later frees the space
            _client().images.remove(image_ref, noprune=True)
        try:
            _register(key, label, tool_, local, "pull", progress)
        except Exception:
            _client().images.remove(local)
            raise

    return start_job("pull", key, work, actor)


def upload_path() -> Path:
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    return UPLOAD_DIR / f"upload-{secrets.token_hex(8)}.tar"


def check_upload_space(size: int):
    if size > config.IMAGE_UPLOAD_MAX_MB * 1024 * 1024:
        raise ImageError(tr('파일이 너무 큽니다 (최대 {0}MB, RWS_IMAGE_UPLOAD_MAX_MB).', config.IMAGE_UPLOAD_MAX_MB))
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    free = shutil.disk_usage(UPLOAD_DIR).free
    # the archive, plus roughly its unpacked size again inside Docker's storage on the same volume
    if size and free < size * 3:
        raise ImageError(tr('데이터 볼륨 여유 공간이 부족합니다 (여유 {0}MB).', free // 2**20))


def _archive_tags(archive: Path) -> list[str]:
    """RepoTags from a docker save archive's manifest.json (plain or gzip-compressed tar)."""
    import json
    import tarfile
    try:
        with tarfile.open(archive, "r:*") as tf:
            m = tf.extractfile("manifest.json")
            manifest = json.load(m) if m else []
    except (tarfile.TarError, KeyError, ValueError, OSError):
        raise ImageError(tr('docker save 로 만든 .tar 또는 .tar.gz 파일이 아닙니다 (manifest.json 없음).'))
    return [t for entry in manifest for t in (entry.get("RepoTags") or [])]


def add_from_upload(key, label, tool_, archive: Path, actor):
    try:
        validate_new(key, label, tool_)
    except Exception:
        archive.unlink(missing_ok=True)
        raise

    def work(progress):
        try:
            progress(tr('아카이브 확인 중'))
            tags = _archive_tags(archive)
            existed = {t for t in tags if docker_info(t)}
            progress(tr('docker load 로 불러오는 중'))
            r = subprocess.run(["docker", "load", "-i", str(archive)], capture_output=True, text=True, timeout=1800)
            if r.returncode != 0:
                raise ImageError(tr('docker load 실패: ') + (r.stderr.strip() or r.stdout.strip())[-500:])
            loaded = re.findall(r"^Loaded image(?: ID)?: (\S+)$", r.stdout, re.M)
            if len(loaded) != 1:
                raise ImageError(tr('아카이브에 이미지가 정확히 1개 있어야 합니다 (찾은 개수 {0}). `docker save 이미지:태그 -o file.tar` 로 하나만 저장하세요.', len(loaded)))
            img = _client().images.get(loaded[0])
            local = f"{CUSTOM_REPO}:{key}"
            img.tag(CUSTOM_REPO, key)
            for t in tags:                  # keep only RWS's own name for what this upload added
                if t not in existed and t != local:
                    _client().images.remove(t, noprune=True)
            try:
                _register(key, label, tool_, local, "upload", progress)
            except Exception:
                _client().images.remove(local)
                raise
        finally:
            archive.unlink(missing_ok=True)

    return start_job("upload", key, work, actor)


def cleanup_uploads():
    """Leftover archives from an interrupted upload or restart."""
    if UPLOAD_DIR.is_dir():
        for f in UPLOAD_DIR.glob("upload-*.tar*"):
            f.unlink(missing_ok=True)


def job_list() -> list[dict]:
    return sorted(jobs.values(), key=lambda j: j["started"], reverse=True)
