"""Environment brief for AI coding agents (Claude Code, Codex) in each workspace.

The same text is shown on the student dashboard as a copy-paste prompt and kept
in a managed block of ~/AGENTS.md and ~/CLAUDE.md, so agents know the public
URL ↔ internal port mapping without the student pasting anything. Claude Code
reads ~/CLAUDE.md from any folder under home; Codex only reads AGENTS.md from the
git root down, so ~/.codex/AGENTS.md (global) carries the block for git projects.
"""
import json
import logging
import subprocess
import threading
from urllib.parse import urlparse

from . import brand, config, db, docker_mgr, i18n, images, proxy

log = logging.getLogger("rws.agentdoc")

BEGIN = "<!-- RWS:BEGIN — 포털이 자동으로 갱신하는 구역입니다. 이 구역 밖에 자유롭게 작성하세요. -->"
END = "<!-- RWS:END -->"
TARGETS = ["~/AGENTS.md", "~/CLAUDE.md", "~/.codex/AGENTS.md"]
# Earlier locations: the block is removed (user text kept) so agents don't read it twice.
RETIRED = ["~/.claude/CLAUDE.md", "~/VIBELAB.md"]
# Older paths keep working so an opt-out made before the GWS/RWS renames still holds.
OPT_OUT = ["~/.config/rws/no-agent-sync", "~/.config/gws/no-agent-sync", "~/.config/vibelab/no-agent-sync"]


def _mb(v: int) -> str:
    return f"{v / 1024:g}GB" if v >= 1024 else f"{v}MB"


def render(username: str) -> str:
    u = db.q1("SELECT * FROM users WHERE username=?", (username,))
    st = db.get_settings()
    host = urlparse(st["site_url"]).hostname or config.SITE_DOMAIN
    proxies = proxy.list_for(username)
    ports = ", ".join(str(p["port"]) for p in proxies)

    rows = "\n".join(
        f"| {p['url']} | {p['port']} | {'prefix 제거' if p['strip_prefix'] else 'prefix 유지'} |" for p in proxies)

    sections = []
    for p in proxies:
        prefix = p["path"].rstrip("/")
        if p["strip_prefix"]:
            sections.append(f"""### {p['path']} → 내부 {p['port']}번 포트 (prefix 제거)
프록시가 `{prefix}` 를 떼고 내부 `{p['port']}` 포트의 `/` 로 전달한다. 앱은 루트(`/`) 기준으로 만들면 된다.
단, 브라우저 주소는 `{p['path']}` 아래이므로:
- HTML·JS 안의 링크·이미지·CSS·fetch 경로는 **상대 경로**로 쓴다 (`./style.css`, `api/items`). `/style.css` 처럼 `/` 로 시작하면 포털로 가서 깨진다.
- 정적 빌드는 base 를 상대 경로로: Vite `base: './'`.
- 적합: 정적 사이트, `python -m http.server`, Express/Flask/FastAPI 같은 일반 서버·API.
- **Vite/Next 개발 서버(HMR)는 이 방식에서 동작하지 않는다.** 필요하면 사용자에게 포털의 배포 탭에서 이 주소를 ‘prefix 유지’로 바꾸라고 안내하고, 아래 ‘prefix 유지’ 규칙을 따른다.""")
        else:
            sections.append(f"""### {p['path']} → 내부 {p['port']}번 포트 (prefix 유지)
프록시가 경로를 그대로(`{p['path']}...`) 전달한다. **앱 자체가 `{prefix}` 하위 경로에서 서비스되도록** 설정한다.
- Vite: `base: '{p['path']}'`, `server: {{ host: '0.0.0.0', port: {p['port']}, allowedHosts: ['{host}'] }}`
- Next.js: `next.config` 에 `basePath: '{prefix}'`, `allowedDevOrigins: ['{host}']` · 실행 `next dev -H 0.0.0.0 -p {p['port']}`
- Express: 라우트를 `app.use('{prefix}', router)` 아래에 둔다 · 정적 파일도 `app.use('{prefix}', express.static(...))`
- Flask/FastAPI: 모든 라우트를 `{prefix}` 아래에 둔다 (Blueprint `url_prefix` / `APIRouter(prefix=...)`).""")

    codex = images.tool(u["image"]) == "codex"
    tools = ("Codex CLI(시스템에 설치됨, 재설치 금지)" if codex
             else "Claude Code 는 `curl -fsSL https://claude.ai/install.sh | bash` 로 설치")
    tool_name = "Codex" if codex else "Claude Code"
    site = brand.name()
    if i18n.lang() == "en":
        return _render_en(username, u, host, proxies, ports, codex, site)
    return f"""# {site} 실습 서버 환경 — {username}

이 머신은 {site} 바이브 코딩 실습 서버다. 코드를 작성·실행·배포할 때 아래 환경을 반드시 따른다.

## 작업 폴더
- {tool_name} 는 홈(`~`)에서 실행된다. 홈에 프로젝트 파일을 바로 만들지 않는다.
- 새 프로젝트는 **`~/myapp`** 폴더를 만들어 그 안에서 작업한다 (`mkdir -p ~/myapp`). 사용자가 다른 이름을 말하면 `~/<그 이름>` 을 쓰고, 프로젝트가 여러 개면 프로젝트마다 `~` 아래 폴더를 따로 만든다.
- 명령은 프로젝트 폴더 기준으로 실행한다 (예: `cd ~/myapp && npm install`). 이미 있는 프로젝트를 이어서 할 때는 먼저 `ls ~` 로 폴더를 확인한다.

## 서버 사양
- Ubuntu 22.04 (Docker 컨테이너) · Node.js 22 · Python 3.10 · {tools} · `sudo` 사용 가능
- {u['cpus']:g} vCPU · **메모리 {_mb(u['mem_mb'])}** · 홈 디스크 {_mb(u['home_quota_mb'])} (`~` 밖 시스템 영역 {_mb(u['rootfs_mb'])})
- 메모리를 넘으면 디스크 스왑을 쓰며 크게 느려지고, 스왑 여유까지 다 쓰면 프로세스가 강제 종료된다. 아래 ‘자원 아껴 쓰기’를 반드시 따르고, 무거운 작업이 불가피하면 먼저 사용자에게 알린다.
- 전역 npm 패키지는 `~/.npm-global` 에 설치된다 (`npm i -g` 에 sudo 불필요).

## 자원 아껴 쓰기 (이 서버의 최우선 원칙)
메모리 {_mb(u['mem_mb'])} · 디스크 {_mb(u['home_quota_mb'])} 안에서 AI 도구({tool_name} 자체가 150~300MB 사용)까지 함께 돌아간다. 기능이 같다면 항상 가장 가벼운 방법을 고르고, 무엇을 골랐는지 사용자에게 짧게 설명한다.

### 배포 (공개 주소에 띄워 둘 때)
- 띄워 두는 앱은 개발 서버가 아니라 **빌드 결과물**로 실행한다. 개발 서버(Vite·`next dev`·`--reload`·nodemon)는 파일 감시·HMR 로 수백 MB 를 쓰므로 작업할 때만 켜고 끝나면 끈다.
- **홈 디렉터리(`~`, `/home/{username}`)를 그대로 웹에 공개하지 않는다.** `python3 -m http.server --directory ~`, 홈에서 `cd ~ && python3 -m http.server`, `express.static(os.homedir())`처럼 홈 전체를 서빙하면 `~/.codex/auth.json`(로그인 토큰), `~/.ssh`(SSH 키), `.env`, DB 파일, 다른 프로젝트 소스까지 누구나 내려받을 수 있다. 사이트 파일은 반드시 전용 폴더(예: `~/mysite/`, 빌드했다면 `~/mysite/dist/`)에 두고 그 폴더만 서빙한다. 홈에 `index.html` 등이 이미 있으면 새 폴더로 옮긴 뒤 서빙한다. 서빙 폴더 안에도 `.env`·`*.db`·`.git` 같은 비공개 파일을 두지 않는다.
- 프론트엔드만 있으면 정적 빌드 후 파이썬 내장 서버로 서빙한다 (추가 설치 없음, 약 20MB): `npm run build` → `python3 -m http.server <포트> --bind 0.0.0.0 --directory dist`
- Next.js 는 가능하면 정적 내보내기(`output: 'export'` → `out/` 서빙). 서버 기능이 꼭 필요할 때만 `next build && next start` 를 쓴다.
- 백엔드는 프로세스 1개로: Express 는 `node server.js` (pm2 cluster 등 여러 인스턴스 금지), FastAPI 는 `uvicorn main:app --host 0.0.0.0 --port <포트> --workers 1` (`--reload` 없이), Flask 는 `flask run --host 0.0.0.0 --port <포트>`.
- 프론트+API 는 서버 하나가 정적 파일과 API 를 함께 서빙하게 해 프로세스 수를 줄인다 (Express `express.static('dist')`, FastAPI `StaticFiles`).
- 빌드는 메모리를 많이 쓴다. 다른 서버를 잠시 끄고 하나씩 빌드한다. Node 빌드가 `Killed`(exit 137)로 끝나면 `NODE_OPTIONS=--max-old-space-size=512 npm run build` 처럼 힙을 제한해 다시 시도한다.

### 데이터베이스
- 기본은 **SQLite** (서버 프로세스 없음, 데이터는 홈의 파일 하나). Python 은 내장 `sqlite3`, Node 22 는 설치 없이 내장 `node:sqlite` (`const {{ DatabaseSync }} = require('node:sqlite')`, 실험 기능 경고는 무시해도 됨) 또는 `better-sqlite3`.
- 설정값·수십 건 정도의 작은 데이터는 JSON 파일로 충분하다.
- MySQL·PostgreSQL·MongoDB·Redis 서버를 이 머신에 설치하지 않는다. 각각 상시 수백 MB 를 쓰고, `apt` 로 설치한 것은 시스템 영역({_mb(u['rootfs_mb'])})에 들어가 인스턴스 재생성 때 사라진다. 사용자가 꼭 원하면 외부 무료 호스팅 DB 를 제안한다.
- DB 파일은 홈 안(예: `~/myapp/data/app.db`)에 두고 `.gitignore` 에 넣는다.

### 의존성·디스크
- 꼭 필요한 패키지만 설치하고, 같은 일을 하는 가벼운 것을 고른다 (예: 날짜 처리는 내장 `Intl` 또는 `dayjs`). 거대한 UI 프레임워크·템플릿을 이유 없이 추가하지 않는다.
- 설치 후 캐시를 정리한다: `npm cache clean --force`, pip 는 `pip install --no-cache-dir`. 안 쓰는 프로젝트의 `node_modules` 는 지운다.
- 업로드 파일·로그가 끝없이 쌓이지 않게 크기 제한이나 정리를 넣는다.

### 사용량 확인
- `free`·`top` 은 서버 전체 메모리를 보여 주므로 이 인스턴스의 사용량이 아니다. 이 인스턴스 사용량·한도는: `echo "$(( $(grep '^anon ' /sys/fs/cgroup/memory.stat | cut -d' ' -f2) / 1048576 ))MB / $(( $(cat /sys/fs/cgroup/memory.max) / 1048576 ))MB"`
- 메모리를 많이 쓰는 프로세스: `ps -eo rss,args --sort=-rss | head` (RSS 단위 KB)
- 안 쓰는 서버는 끈다: `tmux ls` → `tmux kill-session -t <이름>`

## 공개 주소 ↔ 내부 포트 (리버스 프록시)
| 공개 URL | 내부 포트 | 경로 전달 |
|---|---|---|
{rows}

공통 규칙:
- 서버는 반드시 **`0.0.0.0`** 에 바인딩한다. `localhost`/`127.0.0.1` 이면 공개 주소로 접속되지 않는다.
- 외부에 공개되는 포트는 위 표의 포트({ports})뿐이다. 새 서비스는 이 포트 중 하나에 띄운다. 포트가 더 필요하면 사용자에게 포털에서 배포 주소를 추가(최대 3개)하라고 안내한다.
- HTTPS 는 앞단 게이트웨이가 처리한다. 앱은 **HTTP** 로 실행한다. 요청에는 `Host: {host}`, `X-Forwarded-Proto: https`, `X-Forwarded-Prefix` 헤더가 붙는다. 개발 서버의 호스트 검사(Vite `allowedHosts` 등)에 `{host}` 를 허용한다.
- 웹소켓은 그대로 전달된다. 요청 본문은 최대 50MB.

{chr(10).join(sections)}

## 실행·확인
- SSH 를 끊어도 서버가 계속 돌도록 `tmux` 안에서 실행한다: `tmux new -s app` → 실행 → `Ctrl+B` `D` 로 빠져나오기, 복귀는 `tmux attach -t app`.
- **배포한 앱은 반드시 `~/.rws/autostart` 에 실행 명령을 등록한다.** 서버가 재부팅되거나 인스턴스가 재시작되면 손으로 띄운 프로세스는 모두 꺼지고, 이 파일에 적힌 명령만 자동으로 다시 실행된다. 한 줄에 명령 하나, `#` 은 주석이다. 예: `cd ~/myapp && node server.js`, `cd ~/site && python3 -m http.server 3000 --bind 0.0.0.0 --directory dist`. 개발 서버가 아니라 배포용 명령을 적는다. 자동 실행된 앱은 `tmux attach -t autostart` 로 볼 수 있다 (창마다 앱 하나).
- 내부 확인: prefix 제거 주소는 `curl -i http://localhost:<포트>/`, prefix 유지 주소는 경로까지 포함해 `curl -i http://localhost:<포트>/{username}.../`
- 공개 확인: 위 표의 공개 URL 을 브라우저나 `curl -I` 로 연다. 502 페이지가 나오면 앱이 꺼져 있거나 0.0.0.0/포트가 다른 것이다.
- GitHub 에 push 할 때는 SSH 주소(`git@github.com:아이디/저장소.git`)를 쓴다. `~/.ssh/id_ed25519` 키가 없거나 `Permission denied (publickey)` 가 나오면, 사용자에게 포털의 **SSH 키 설정 › 서버 → GitHub** 안내를 따라 키를 등록하라고 알려준다. 개인 키를 출력하거나 다른 곳에 복사하지 않는다.
- 디스크 확인: `df -h ~` · 큰 폴더 찾기: `du -sh ~/* ~/.[!.]* 2>/dev/null | sort -h | tail`
"""


BEGIN_EN = "<!-- RWS:BEGIN — maintained by the portal. Write freely outside this block. -->"


def _render_en(username, u, host, proxies, ports, codex, site) -> str:
    rows = "\n".join(
        f"| {p['url']} | {p['port']} | {'prefix stripped' if p['strip_prefix'] else 'prefix kept'} |" for p in proxies)
    sections = []
    for p in proxies:
        prefix = p["path"].rstrip("/")
        if p["strip_prefix"]:
            sections.append(f"""### {p['path']} → internal port {p['port']} (prefix stripped)
The proxy removes `{prefix}` and forwards to `/` on internal port `{p['port']}`. Build the app as if it lived at the root (`/`).
But the browser address is under `{p['path']}`, so:
- Use **relative paths** for links, images, CSS and fetch calls in HTML/JS (`./style.css`, `api/items`). A path starting with `/` (like `/style.css`) goes to the portal and breaks.
- Static builds use a relative base: Vite `base: './'`.
- Good for: static sites, `python -m http.server`, ordinary servers/APIs such as Express, Flask, FastAPI.
- **Vite/Next dev servers (HMR) do not work in this mode.** If needed, tell the user to switch this address to ‘prefix kept’ in the portal's Deployments tab, then follow the ‘prefix kept’ rules below.""")
        else:
            sections.append(f"""### {p['path']} → internal port {p['port']} (prefix kept)
The proxy forwards the path unchanged (`{p['path']}...`). **Configure the app itself to be served under `{prefix}`.**
- Vite: `base: '{p['path']}'`, `server: {{ host: '0.0.0.0', port: {p['port']}, allowedHosts: ['{host}'] }}`
- Next.js: `basePath: '{prefix}'`, `allowedDevOrigins: ['{host}']` in `next.config` · run `next dev -H 0.0.0.0 -p {p['port']}`
- Express: mount routes under `app.use('{prefix}', router)` · static files too: `app.use('{prefix}', express.static(...))`
- Flask/FastAPI: put every route under `{prefix}` (Blueprint `url_prefix` / `APIRouter(prefix=...)`).""")

    tools = ("Codex CLI (installed system-wide, do not reinstall)" if codex
             else "install Claude Code with `curl -fsSL https://claude.ai/install.sh | bash`")
    tool_name = "Codex" if codex else "Claude Code"
    mem, disk, rootfs = _mb(u['mem_mb']), _mb(u['home_quota_mb']), _mb(u['rootfs_mb'])
    return f"""# {site} lab server environment — {username}

This machine is a {site} vibe-coding lab server. Always follow the environment below when writing, running and deploying code.

## Working folder
- {tool_name} runs in the home folder (`~`). Do not create project files directly in home.
- Create a **`~/myapp`** folder for a new project and work inside it (`mkdir -p ~/myapp`). If the user names it differently, use `~/<that name>`; for several projects, make one folder per project under `~`.
- Run commands from the project folder (e.g. `cd ~/myapp && npm install`). When continuing an existing project, check the folders with `ls ~` first.

## Server specs
- Ubuntu 22.04 (Docker container) · Node.js 22 · Python 3.10 · {tools} · `sudo` available
- {u['cpus']:g} vCPU · **memory {mem}** · home disk {disk} (system area outside `~`: {rootfs})
- Above the memory limit the instance swaps to disk and slows down a lot; when the swap allowance runs out too, processes are killed. Always follow ‘Use resources sparingly’ below, and tell the user first when a heavy task is unavoidable.
- Global npm packages install into `~/.npm-global` (no sudo needed for `npm i -g`).

## Use resources sparingly (the top rule on this server)
The AI tool itself ({tool_name} uses 150–300MB) runs inside the same {mem} of memory and {disk} of disk. When features are equal, always pick the lightest option and briefly tell the user what you chose.

### Deployment (keeping an app up on a public address)
- Run deployed apps from a **build**, not a dev server. Dev servers (Vite, `next dev`, `--reload`, nodemon) use hundreds of MB for file watching and HMR: run them only while working and stop them afterwards.
- **Never serve the home folder (`~`, `/home/{username}`) to the web as is.** Serving all of home — `python3 -m http.server --directory ~`, `cd ~ && python3 -m http.server`, `express.static(os.homedir())` — lets anyone download `~/.codex/auth.json` (login token), `~/.ssh` (SSH keys), `.env`, database files and other projects' source. Keep site files in a dedicated folder (e.g. `~/mysite/`, or `~/mysite/dist/` after a build) and serve only that folder. If `index.html` and friends already sit in home, move them to a new folder first. Keep private files such as `.env`, `*.db`, `.git` out of the served folder too.
- Frontend only: build it and serve it with Python's built-in server (nothing to install, about 20MB): `npm run build` → `python3 -m http.server <port> --bind 0.0.0.0 --directory dist`
- Next.js: prefer static export (`output: 'export'` → serve `out/`). Use `next build && next start` only when server features are really needed.
- One process per backend: Express `node server.js` (no pm2 cluster or multiple instances), FastAPI `uvicorn main:app --host 0.0.0.0 --port <port> --workers 1` (without `--reload`), Flask `flask run --host 0.0.0.0 --port <port>`.
- Frontend + API: let one server serve both the static files and the API to keep the process count down (Express `express.static('dist')`, FastAPI `StaticFiles`).
- Builds use a lot of memory. Stop other servers for a moment and build one at a time. If a Node build ends with `Killed` (exit 137), retry with a capped heap: `NODE_OPTIONS=--max-old-space-size=512 npm run build`.

### Databases
- Default to **SQLite** (no server process, data is one file in home). Python has built-in `sqlite3`; Node 22 has built-in `node:sqlite` with nothing to install (`const {{ DatabaseSync }} = require('node:sqlite')`; the experimental warning can be ignored) or `better-sqlite3`.
- Settings or a few dozen records fit in a JSON file.
- Do not install MySQL, PostgreSQL, MongoDB or Redis servers on this machine. Each uses hundreds of MB all the time, and anything installed with `apt` lands in the system area ({rootfs}) and disappears when the instance is recreated. If the user really wants one, suggest a free external hosted database.
- Keep database files inside home (e.g. `~/myapp/data/app.db`) and add them to `.gitignore`.

### Dependencies and disk
- Install only the packages you need and pick light ones that do the job (e.g. built-in `Intl` or `dayjs` for dates). Do not add huge UI frameworks or templates without a reason.
- Clean caches after installing: `npm cache clean --force`, and `pip install --no-cache-dir`. Delete `node_modules` of projects no longer in use.
- Cap or clean up uploads and logs so they cannot grow forever.

### Checking usage
- `free` and `top` show the whole server's memory, not this instance's. This instance's usage and limit: `echo "$(( $(grep '^anon ' /sys/fs/cgroup/memory.stat | cut -d' ' -f2) / 1048576 ))MB / $(( $(cat /sys/fs/cgroup/memory.max) / 1048576 ))MB"`
- Processes using the most memory: `ps -eo rss,args --sort=-rss | head` (RSS in KB)
- Stop servers you are not using: `tmux ls` → `tmux kill-session -t <name>`

## Public address ↔ internal port (reverse proxy)
| Public URL | Internal port | Path forwarding |
|---|---|---|
{rows}

Common rules:
- Always bind servers to **`0.0.0.0`**. With `localhost`/`127.0.0.1` the public address cannot reach them.
- Only the ports in the table above ({ports}) are public. Run new services on one of them. If more ports are needed, tell the user to add a deployment address in the portal (up to 3).
- The gateway in front handles HTTPS. Run the app over **HTTP**. Requests carry `Host: {host}`, `X-Forwarded-Proto: https` and `X-Forwarded-Prefix` headers. Allow `{host}` in dev-server host checks (Vite `allowedHosts` etc.).
- WebSockets are passed through. Request bodies are limited to 50MB.

{chr(10).join(sections)}

## Running and checking
- Run servers inside `tmux` so they keep running after SSH disconnects: `tmux new -s app` → run → `Ctrl+B` `D` to detach, `tmux attach -t app` to return.
- **Always register a deployed app's start command in `~/.rws/autostart`.** When the server reboots or the instance restarts, every process started by hand stops, and only the commands in this file start again automatically. One command per line; `#` starts a comment. Examples: `cd ~/myapp && node server.js`, `cd ~/site && python3 -m http.server 3000 --bind 0.0.0.0 --directory dist`. Write the deployment command, not a dev server. Autostarted apps can be watched with `tmux attach -t autostart` (one window per app).
- Internal check: for a prefix-stripped address `curl -i http://localhost:<port>/`; for a prefix-kept address include the path, `curl -i http://localhost:<port>/{username}.../`
- Public check: open the public URL from the table in a browser or with `curl -I`. A 502 page means the app is not running or is not on 0.0.0.0 / the right port.
- Push to GitHub with the SSH address (`git@github.com:<id>/<repo>.git`). If there is no `~/.ssh/id_ed25519` key or you get `Permission denied (publickey)`, tell the user to register a key by following the portal's **SSH keys › Server → GitHub** guide. Never print the private key or copy it anywhere.
- Disk usage: `df -h ~` · biggest folders: `du -sh ~/* ~/.[!.]* 2>/dev/null | sort -h | tail`
"""


_SYNC_SCRIPT = r'''
import json, os, re, sys, tempfile
d = json.load(sys.stdin)
home = os.path.expanduser("~")
if any(os.path.exists(os.path.expanduser(p)) for p in d["opt_out"]):
    sys.exit(0)
block = d["begin"] + "\n" + d["body"].rstrip() + "\n" + d["end"]
pat = re.compile(r"<!-- (?:RWS|GWS|VIBELAB):BEGIN.*?<!-- (?:RWS|GWS|VIBELAB):END -->", re.S)  # GWS/VIBELAB: pre-rename blocks
for path in map(os.path.expanduser, d["retired"]):
    if not os.path.isfile(path):
        continue
    old = open(path, encoding="utf-8").read()
    rest = pat.sub("", old, count=1).strip()
    if path.endswith("VIBELAB.md") or not rest:
        os.remove(path)  # VIBELAB.md was fully generated
    elif rest != old.strip():
        open(path, "w", encoding="utf-8").write(rest + "\n")
for path in map(os.path.expanduser, d["targets"]):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    old = open(path, encoding="utf-8").read() if os.path.isfile(path) else ""
    if pat.search(old):
        new = pat.sub(lambda m: block, old, count=1)
    else:
        new = block + ("\n\n" + old if old.strip() else "\n")
    if new != old:
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path))
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(new)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
'''


def sync(username: str):
    """Write the brief into the running workspace (as the student, inside the container)."""
    c = docker_mgr.get_container(username)
    if not c or c.status != "running":
        return
    payload = json.dumps({"body": render(username), "begin": BEGIN_EN if i18n.lang() == "en" else BEGIN, "end": END,
                          "targets": TARGETS, "retired": RETIRED, "opt_out": OPT_OUT})
    r = subprocess.run(["docker", "exec", "-i", "-u", username, "-w", f"/home/{username}",
                        "-e", f"HOME=/home/{username}", config.container_name(username),
                        "python3", "-c", _SYNC_SCRIPT],
                       input=payload, capture_output=True, text=True, timeout=30)
    if r.returncode != 0:
        log.warning("agent brief sync failed for %s: %s", username, r.stderr.strip()[-300:])


def sync_async(*usernames: str):
    names = usernames or tuple(config.USERNAMES)

    def run():
        for n in names:
            try:
                sync(n)
            except Exception:
                log.exception("agent brief sync failed for %s", n)
    threading.Thread(target=run, daemon=True).start()
