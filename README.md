# RWS — Release Web Service

바이브 코딩 실습 서버 배포 시스템. 학생 계정(기본 user00~user18)마다 Docker 컨테이너 기반 개인 리눅스 서버를 할당하고,
웹 포털(`https://<RWS_DOMAIN>`)에서 승인·관리·모니터링합니다.

- 사이트 이름 기본값은 **RWS** 입니다. `.env` 의 `RWS_BRAND` 나 관리 콘솔 › 설정 › ‘사이트 이름 · 로고’에서 바꾸고, 로고 이미지도 올릴 수 있습니다.
- 환경변수(`RWS_*`), 서비스(`rws.service`), 이미지(`rws-workspace:*`), 데이터 경로(`/srv/rws-data`) 같은 내부 이름은 모두 `rws` 접두어를 씁니다. v1.1 이전의 `GWS_*` 환경변수, 이미지의 `GWS_USER`/`/etc/ssh/gws_keys`, 학생 홈의 `~/.gws/autostart` 도 계속 인식합니다. 기존 서버 이전 방법은 [docs/install.md](docs/install.md#gws에서-rws로-이전) 를 참고하세요.

## 구성

| 구성 요소 | 위치 |
|---|---|
| 제어 서버 (FastAPI) | `app/` — systemd `rws.service`, 127.0.0.1:`RWS_PORT`(기본 8100) |
| 포털 UI | `static/` (login / dashboard / admin, 비교 분석 `js/compare.js`) |
| 학생 이미지 | `workspace/` → `rws-workspace:codex` (Codex CLI 포함) / `rws-workspace:basic` (기본·Claude Code 실습용). Ubuntu 22.04, Node 22, Python 3.10, sshd. 계정별 선택: 인스턴스 › 리소스 설정 또는 목록에서 ‘이미지 변경’, 새 계정 기본값은 설정 › 기본 이미지 또는 워크스페이스 이미지 목록의 ‘기본으로 지정’ |
| Codex 자동 업데이트 | `scripts/update-codex.sh` — 매일 04:30(KST) `rws-codex-update.timer` 가 npm 최신 Codex CLI 확인 → 새 버전이면 `rws-workspace:codex` 재빌드·검사 후 교체 (이전 이미지는 `:codex-prev`). 로그 `/srv/rws-data/app/codex-update.log` |
| Codex 실행 방식 | 이미지의 `/usr/local/bin/codex` 래퍼가 TUI를 `--no-daemon` 으로 실행 (별도 데몬 프로세스가 메모리를 두 배로 써 OOM으로 죽는 문제 방지). 끄려면 `RWS_CODEX_DAEMON=1 codex` |
| nginx | `/etc/nginx/sites-available/rws`, 생성 파일 `/etc/nginx/rws/proxies.conf` (템플릿 `deploy/*.in`) |
| 설정 | `.env` (`.env.example` 참고) — 도메인, 포트, 경로, 계정 수, 네트워크 |
| 데이터 볼륨 | `/srv/rws-data` (XFS 루프 이미지 42GB, prjquota) — Docker 데이터, 홈, DB 모두 여기 |
| DB / 로그 | `/srv/rws-data/app/rws.db`, `/srv/rws-data/app/rws.log` |

## 설치

```bash
git clone <this repo> ~/rws && cd ~/rws
sudo scripts/install.sh --domain lab.example.com   # 패키지·XFS 볼륨·Docker·nginx·이미지·서비스 (--dry-run 으로 미리 보기)
```

끝나면 `http://<서버>/admin/setup` (관리 콘솔 › **초기 설정**)에서 사이트 주소, SSH 호스트, 학생 기본 비밀번호, 이름·로고, 외부 SSH 포트를 입력합니다.
이 페이지가 서버 상태(볼륨, Docker, 이미지, nginx, 방화벽, HTTPS, 포트)를 점검하고 버튼으로 고칩니다.
DNS·HTTPS·방화벽·공유기 포워딩처럼 서버 밖에서 할 일과 수동 설치, 문제 해결, 백업은 **[docs/install.md](docs/install.md)** 에 있습니다.

## 워크스페이스 이미지 추가

관리 콘솔 › 워크스페이스 이미지 › ‘이미지 추가’ (`app/images.py`). 등록한 이미지는 인스턴스 ‘이미지 변경’과 설정 › 기본 이미지에서 고를 수 있습니다.

| 방식 | 입력 | 비고 |
|---|---|---|
| 서버 이미지 | 이 서버의 Docker 이미지 이름 (`my-ws:latest`) | 같은 이름으로 다시 빌드하면 이후 재생성되는 컨테이너부터 반영 |
| 레지스트리 | `ghcr.io/org/ws:1.0` 등 | 서버가 직접 pull, 비공개는 `sudo docker login` 먼저. `rws-custom:<키>` 로 저장 |
| 파일 업로드 | `docker save 이미지:태그 \| gzip > ws.tar.gz` | 최대 `RWS_IMAGE_UPLOAD_MAX_MB`(기본 8192MB), 이미지 1개. nginx 앞단 게이트웨이의 업로드 한도도 확인 |

- 이미지 필수 조건과 예시 Dockerfile: [docs/workspace-image.md](docs/workspace-image.md)
- 등록 전에 테스트 컨테이너(네트워크 없음)를 띄워 워크스페이스 규칙을 검사합니다: 엔트리포인트가 `RWS_USER`/`RWS_UID` 계정을 만들고 `/etc/ssh/rws_keys` 에 호스트 키를 둔 뒤 `sshd -D` 실행, `bash`·`sudo`·`chpasswd`·`tmux`, `/etc/ssh/sshd_config`. 가장 쉬운 방법은 `FROM rws-workspace:basic` 으로 시작하는 것입니다.
- AI 도구(Codex / Claude Code)를 이미지마다 지정 → 학생 포털 시작 가이드와 `AGENTS.md`/`CLAUDE.md` 내용이 바뀝니다.
- 쓰는 계정이 있거나 기본 이미지로 지정된 이미지, 기본 제공 이미지(codex, basic)는 삭제할 수 없습니다.

## 계정별 리소스 (기본값, 관리 콘솔에서 변경 가능)

- 홈 디렉터리 1.5GB (XFS 프로젝트 쿼터), 시스템 영역 512MB (컨테이너 rootfs 한도)
- 메모리: (호스트 RAM − 1.5GB) ÷ 활성 계정 수 (16GB·19계정 기준 768MB), 1 vCPU, 프로세스 1024개
  - 계정 비활성화: 인스턴스 작업 메뉴 › ‘계정 비활성화’ — 로그인 차단, 컨테이너 중지, 배포 주소 비활성. 파일·설정은 유지되고 메모리 할당 계산에서 빠짐. ‘계정 활성화’ 하면 미승인 상태로 돌아감
  - 메모리 일괄 분배: 인스턴스 목록 ‘메모리 분배’ — 선택한(없으면 모든 활성) 계정에 같은 한도를 재시작 없이 적용. 기본값은 남은 수용량 ÷ 대상 수. 계정당 상한은 호스트 수용량
- SSH 포트: 내부 50000~50018 (컨테이너가 이 서버에 바인딩) ← 게이트웨이 외부 포트 (학생에게 안내)
  - 외부 포트 매핑: 설정 › 외부 SSH 포트 매핑 (`user01 38821` 형식), 계정별로는 인스턴스 › 리소스 설정
- 배포 주소: 기본 `/user01/` → 3000번 포트, 추가 최대 3개 `/user01-<이름>/`
  - 경로 전달: `prefix 제거`(기본, 정적·일반 서버) / `prefix 유지`(Vite·Next 개발 서버, 앱에 base path 설정)
  - 학생 포털 왼쪽 메뉴 ‘배포 중인 사이트 보기’ → 공개 목록 `/releases` 로 연결 (학생 포털 안에는 다른 학생 목록 없음)
  - 배포 주소별 설명(100자): 학생 포털 배포 표의 ‘설명’, 관리 콘솔 인스턴스 › 배포 탭에서 편집 → 모든 목록에 표시
  - 공개 배포 목록 (로그인 없음): `https://<RWS_DOMAIN>/releases` (API `/api/public/releases`, 사이트 `<title>` 60초 캐시)
    - 좋아요: 브라우저 쿠키(`rws_voter`, `/api/public/` 경로 한정)당 사이트별 1회, 방문자 IP당 10분 300회 제한. 배포 주소 삭제·인스턴스 초기화 시 함께 삭제
- 앱 자동 실행: 학생이 `~/.rws/autostart` 에 한 줄에 하나씩 적은 명령을 컨테이너가 시작될 때마다(호스트 재부팅, 재시작, 콘솔 시작) tmux 세션 `autostart` 에서 학생 권한으로 실행 (`docker_mgr.watch_starts` — Docker start 이벤트 감시, 제어 서버 기동 시 15분 이내 시작된 컨테이너도 처리). 세션이 이미 있으면 건너뜀. 실행 기록은 이벤트 `instance.autostart`
- AI 도구 환경 설명: `app/agentdoc.py` 가 생성 → 학생 포털 ‘프롬프트 복사’ + 컨테이너의 `~/CLAUDE.md`, `~/AGENTS.md`, `~/.codex/AGENTS.md`(git 프로젝트용 전역, 모두 `RWS:BEGIN`~`RWS:END` 구역만) 자동 갱신

## 보안

- SSH 강화: 컨테이너 시작 시마다 sshd 설정 맨 앞에 `AllowUsers <계정>`, `MaxAuthTries 3`, `LoginGraceTime 20`, `MaxStartups 10:30:30` 적용 (`docker_mgr.harden_sshd`)
- 외부 봇의 SSH 대입 시도(계정 이름이 아닌 root/admin 등)는 `ssh.scan` 으로, 학생 본인 계정 실패는 `ssh.failed` 로 따로 기록

- 비밀번호 2종: 포털 로그인(기본값 `RWS_DEFAULT_PASSWORD`, 첫 로그인 시 학생이 변경) / SSH(계정별 자동 생성 `xxxx-xxxx-xxxx`, 포털에 표시)
  - 관리자: 로그인 비밀번호 초기화(기본값) · 재설정(임의 값) · SSH 비밀번호 재발급 — 인스턴스 작업 메뉴/우클릭

- 학생 컨테이너끼리 통신 차단 (`enable_icc=false`), 컨테이너 → 호스트/사설망 신규 연결 차단 (iptables, 시작 시 자동 적용)
- 포털 세션 쿠키는 학생 앱으로 전달되지 않음 (nginx에서 제거)
- 학생 앱이 같은 도메인을 쓰므로, 모든 API는 페이지 로드시에만 전달되는 CSRF 토큰을 요구하고 콘솔 페이지는 iframe/fetch로 읽을 수 없음

## 운영 명령어

```bash
sudo systemctl restart rws          # 제어 서버 재시작
sudo tail -f /srv/rws-data/app/rws.log
sudo docker ps --filter label=rws=1 # 학생 컨테이너 목록
# 이미지 갱신 후 새 이미지 적용은 콘솔의 '초기화' 또는 리소스 설정 저장(재생성) 시 반영
sudo ~/rws/scripts/update-codex.sh            # Codex 최신 버전으로 이미지 갱신 (--force 강제, --apply SSH 미접속 인스턴스 재생성)
sudo docker tag rws-workspace:codex-prev rws-workspace:codex   # Codex 이미지 롤백
cd ~/rws/workspace && sudo docker build --target codex -t rws-workspace:codex . && sudo docker build --target basic -t rws-workspace:basic .
```
