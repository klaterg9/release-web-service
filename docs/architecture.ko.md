# RWS 아키텍처와 주요 기술

RWS 가 어떤 부품으로 이루어져 있고, 각 부분이 어떤 기술로 어떻게 동작하는지 정리한 문서입니다.
설치 방법은 [install.ko.md](install.ko.md), 보안은 [security.ko.md](security.ko.md), 운영 요약은 [README](../README.ko.md) 를 보세요. English: [architecture.en.md](architecture.en.md)

## 1. 전체 구조

```
 학생 PC ──SSH (외부 포트)──▶ [게이트웨이/공유기] ──▶ 호스트 :50000+NN ──DNAT──▶ rws-userNN :22 (sshd)
 브라우저 ──HTTP(S)────────▶ [TLS 게이트웨이] ────▶ nginx :80
                                                     ├─ /user01/…  ─▶ 172.30.0.(10+NN):<포트>  (학생 앱)
                                                     └─ 그 밖       ─▶ 127.0.0.1:8100           (제어 서버)

 제어 서버 (FastAPI, systemd rws.service, root)
   ├─ Docker API ── 학생 컨테이너 생성·시작·한도 변경
   ├─ nginx 설정 생성 (/etc/nginx/rws/proxies.conf) + reload
   ├─ XFS 프로젝트 쿼터 (xfs_quota) ── 홈 용량
   ├─ iptables ── 컨테이너 격리, SSH 블랙리스트
   ├─ fail2ban ── 규칙 켜기/끄기, 화이트리스트
   └─ SQLite (WAL) ── 계정, 세션, 배포 주소, 설정, 이벤트, 지표
```

| 계층 | 기술 | 위치 |
|---|---|---|
| 제어 서버 | Python 3 · FastAPI · uvicorn, 단일 프로세스 + 백그라운드 스레드 | `app/` |
| 저장소 | SQLite (WAL 모드), 단일 파일 | `/srv/rws-data/app/rws.db` |
| 화면 | 빌드 도구 없는 순수 HTML/CSS/JS (Chart.js 만 vendor) | `static/` |
| 학생 서버 | Docker 컨테이너 (Ubuntu 22.04 + sshd), 계정당 1개 | `workspace/` |
| 웹 진입점 | nginx (포털 + 경로 기반 리버스 프록시) | `deploy/*.in` |
| 데이터 볼륨 | XFS 루프 이미지 (prjquota) — Docker 데이터·홈·DB 전부 | `/srv/rws-data` |
| 보안 | iptables, fail2ban, PBKDF2 비밀번호, CSRF 토큰 | `app/docker_mgr.py`, `app/fail2ban.py`, `app/auth.py` |

파이썬 의존성은 `fastapi`, `uvicorn`, `docker`(Docker SDK), `psutil`, `segno`(QR) 다섯 개뿐입니다.

## 2. 제어 서버 (`app/`)

| 모듈 | 역할 |
|---|---|
| `main.py` | 페이지·JSON API, 시작 시 초기화(DB, 계정, 방화벽, fail2ban 동기화, 메모리 한도 재적용, 수집기 시작) |
| `config.py` | 모든 설치별 값(`RWS_*` 환경변수 / `.env`), 메모리 수용량 계산, 시간대 |
| `db.py` | SQLite 연결·스키마·설정(`settings`)·키값(`kv`)·이벤트 기록 |
| `auth.py` | 비밀번호 해시, 계정 생성, 쿠키 세션 |
| `docker_mgr.py` | 컨테이너 생명주기, 자원 한도, 쿼터, 방화벽, sshd 강화, 자동 실행 |
| `proxy.py` | 배포 주소 → nginx `location` 생성, 검사 후 reload |
| `images.py` | 워크스페이스 이미지 등록(서버 태그·레지스트리·파일 업로드)과 규격 검사 |
| `agentdoc.py` | AI 도구용 환경 설명(`AGENTS.md`/`CLAUDE.md`) 생성·동기화 |
| `collector.py` | 30초마다 지표 수집, SSH 로그·프록시 로그 집계, 시간별 롤업 |
| `analytics.py` | 버전·실습 기간·임의 구간별 지표 비교 |
| `fail2ban.py` | 규칙 on/off, 화이트리스트, 블랙리스트(iptables `RWS-BLOCK`) |
| `portcheck.py` | 게이트웨이 외부 포트 → 내부 SSH 포트 연결 확인 |
| `setup.py` | 관리 콘솔 › 초기 설정의 상태 점검과 자동 수정 |
| `brand.py` | 사이트 이름·로고 |

### 설정의 두 층
- **`.env` (설치할 때 정하는 값)**: 도메인, 포트, 경로, 계정 수, 네트워크 대역, 시간대. `config.py` 가 읽고, `scripts/render-deploy.sh` 가 같은 값으로 nginx·systemd 템플릿(`deploy/*.in`)을 채웁니다.
- **DB `settings` (운영 중 바꾸는 값)**: 사이트 주소, SSH 호스트, 기본 비밀번호, 호스트 메모리·예약량·스왑 허용량, 기본 이미지, 외부 포트 매핑. 관리 콘솔 › 설정에서 바꾸며 재시작 없이 반영됩니다.

## 3. 학생 워크스페이스 (Docker)

컨테이너 하나 = 학생 한 명의 리눅스 서버입니다 (`docker_mgr._create`).

| 항목 | 구현 |
|---|---|
| 이름·주소 | `rws-userNN`, 전용 브리지 `rws-net`(`rws-br0`)에서 고정 IP `172.30.0.(10+NN)` |
| SSH | 컨테이너 22번 → 호스트 `ssh_port_start + NN` (기본 50000~) 바인딩. 게이트웨이가 외부 포트를 여기로 전달 |
| 홈 | 호스트 `/srv/rws-data/homes/userNN` 바인드 마운트 → 컨테이너를 지워도 파일 유지 |
| 호스트 키 | `/srv/rws-data/hostkeys/userNN` → 재생성해도 SSH 지문이 바뀌지 않음 |
| 홈 용량 | XFS 프로젝트 쿼터 (계정마다 프로젝트 ID) — 기본 1.5GB |
| 시스템 영역 | `storage_opt size` (overlay2 + XFS prjquota) — 기본 512MB |
| CPU·프로세스 | `NanoCpus` (기본 1 vCPU), `pids_limit 1024` |
| 권한 | Docker 기본 권한에서 `NET_RAW` 제거 (`config.WORKSPACE_CAP_DROP`). 이미지의 `ping` 은 파일 권한을 빼 일반 ICMP 소켓으로 동작 |
| 재시작 | `restart_policy unless-stopped`, `init: true`(좀비 프로세스 정리) |
| 로그 | json-file 5MB × 2 |
| 계정 생성 | 이미지 엔트리포인트가 `RWS_USER`/`RWS_UID` 로 사용자를 만들고 `sshd -D` 실행 |

### 이미지
- `workspace/Dockerfile` 멀티 스테이지: `base`(Ubuntu 22.04, Node 22, Python 3.10, sshd, tmux) → `basic`, `codex`(Codex CLI 포함).
- `codex` 래퍼(`/usr/local/bin/codex`)가 TUI 를 `--no-daemon` 으로 실행합니다. 백그라운드 데몬이 메모리를 두 배로 써서 작은 컨테이너에서 OOM 으로 죽던 문제를 막습니다.
- `scripts/update-codex.sh` + `rws-codex-update.timer`: 매일 04:30(`RWS_TZ`) npm 최신 버전을 확인하고, 새 이미지를 빌드·검사한 뒤 교체합니다 (이전 이미지는 `:codex-prev`).
- 관리자가 추가한 이미지는 등록 전에 네트워크 없는 시험 컨테이너로 규격(계정 생성, `chpasswd`, `sudo`, `tmux`, sshd 설정 위치)을 검사합니다.

### 자동 실행
Docker `start` 이벤트를 감시(`watch_starts`)하다가 컨테이너가 켜지면 학생의 `~/.rws/autostart` 명령을 tmux 세션 `autostart` 에서 학생 권한으로 실행합니다. 재부팅 후 학생 앱이 저절로 다시 뜹니다.

### AI 도구 환경 설명
`agentdoc.py` 가 계정별 문서(배포 주소 ↔ 포트, `0.0.0.0` 바인딩, base path, 메모리 한도, 작업 폴더 `~/myapp`)를 만들어 `~/AGENTS.md`, `~/CLAUDE.md`, `~/.codex/AGENTS.md` 의 `RWS:BEGIN`~`RWS:END` 구역에만 씁니다. 학생이 쓴 나머지 내용은 그대로 둡니다. 도구는 홈(`~`)에서 시작하므로 이 파일을 바로 읽고, 프로젝트는 `~/myapp` 에 만듭니다.

## 4. 메모리 관리

cgroup v2 위에서 Docker 의 메모리 한도 두 개를 씁니다.

| Docker 값 | cgroup 파일 | RWS 값 |
|---|---|---|
| `Memory` | `memory.max` | 계정 메모리 한도 (RAM) |
| `MemorySwap − Memory` | `memory.swap.max` | 스왑 허용량 `mem_burst_mb` (기본 512MB) |

동작 순서: RAM 한도까지는 정상 → 넘으면 그 컨테이너만 디스크 스왑으로 밀려나 **느려지지만 살아 있음** → 스왑 허용량까지 다 차면 그때 OOM 으로 프로세스 종료.
`npm install`·빌드처럼 잠깐 튀는 사용은 버티고, 계속 새는 프로그램은 결국 정리됩니다.

- **`memory.high` 는 쓰지 않습니다.** high 를 넘었는데 스왑이 꽉 차면 커널이 그 컨테이너를 끝없이 늦추기만 하고 `memory.max` 에 닿지 않아, 죽지도 않고 멈춘 상태로 남습니다(시험에서 5분 이상 정지 확인).
- **호스트 스왑**: `install.sh` 가 2GB 스왑 파일(`/swap.rws`, `RWS_SWAP_MB`)과 `vm.swappiness=10` 을 설정합니다. 평소에는 거의 스왑하지 않고 한도를 넘은 컨테이너만 씁니다.
- **수용량 계산** (`config.py`): `수용량 = 호스트 메모리 − 호스트 예약량(기본 1.5GB)`, 계정당 공평 몫 = `수용량 ÷ 활성 계정 수` (64MB 단위).
  호스트 메모리는 커널 값(`MemTotal`)을 쓰되, 관리 콘솔 › 설정 › 호스트 메모리에서 직접 넣을 수 있습니다.
- 한도와 스왑 허용량은 `docker update` 와 같은 API 로 **재시작 없이** 바뀌고, 제어 서버가 시작할 때 모든 컨테이너에 다시 적용합니다(`apply_mem_all`).
- **가상 머신 메모리 벌룬 주의**: 하이퍼바이저의 virtio-balloon 이 메모리를 회수하면 `MemTotal` 자체가 줄어듭니다. 학생 서버처럼 메모리를 미리 나눠 주는 용도에는 맞지 않아, 끄려면 커널 옵션 `initcall_blacklist=virtio_balloon_driver_init` 을 씁니다 ([install.ko.md](install.ko.md) 참고).

## 5. 웹 라우팅 (nginx)

- 포털과 학생 앱이 **같은 호스트 이름**을 쓰고 경로로 나뉩니다: 기본 `/user01/`, 추가 최대 3개 `/user01-<이름>/`. 앞단 게이트웨이가 정확한 호스트 이름 하나만 넘겨줘도 동작하게 하기 위해서입니다.
- `proxy.py` 가 승인된 계정의 배포 주소로 `location ^~ /user01/ { proxy_pass http://172.30.0.11:3000/; … }` 를 생성 → `nginx -t` 로 검사 → 실패하면 원래 파일로 되돌리고, 성공하면 reload.
- 경로 전달 두 방식
  - **prefix 제거** (기본): `/user01/x` → 앱의 `/x`. 앱이 보내는 절대 리다이렉트에는 prefix 를 다시 붙입니다(`proxy_redirect`).
  - **prefix 유지**: `/user01/x` → 앱의 `/user01/x`. Vite·Next 처럼 base path 를 아는 개발 서버용.
- 앱이 응답하지 않으면 nginx 가 제어 서버의 안내 페이지(`/_rws/unavailable`)를 보여 줍니다.
- 접근 기록은 별도 로그(`rws_proxy.log`)에 남고, 수집기가 배포 주소별·시간별 요청 수로 집계합니다.

## 6. 인증과 보안

| 영역 | 구현 |
|---|---|
| 포털 비밀번호 | PBKDF2-SHA256 240,000회 + 계정별 salt, 8~64자. 학생은 첫 로그인 때 기본 비밀번호를 바꿔야 함. 계정당 10번 실패 시 5분 잠금 |
| 세션 | 무작위 토큰 쿠키(DB 에는 SHA-256 해시만 저장), 12시간. https 에서는 `__Host-` 접두어 + Secure |
| CSRF | 학생 앱이 같은 도메인을 쓰므로, 모든 API 가 페이지에만 심어진 `X-CSRF-Token` 을 요구 |
| 클릭재킹 | 포털 페이지 `X-Frame-Options: DENY`, `frame-ancestors 'none'` |
| 쿠키 분리 | nginx 가 학생 앱으로 넘기는 요청에서 포털 세션 쿠키를 지움. 학생 응답의 `Service-Worker-Allowed`·`Clear-Site-Data` 헤더 제거 |
| SSH 비밀번호 | 포털과 별개로 계정마다 생성(`xxxx-xxxx-xxxx`). 학생은 SSH 키 등록 후 비밀번호 없이 접속 가능 |
| sshd 강화 | 컨테이너 시작 때마다 `AllowUsers <계정>`, `MaxAuthTries 3`, `LoginGraceTime 20`, `MaxStartups 10:30:30` 을 설정 맨 앞에 넣음 |
| 컨테이너 격리 | `enable_icc=false`(컨테이너끼리 통신 차단), `NET_RAW` 권한 제거(브리지에서 ARP/IP 스푸핑 불가). iptables 로 컨테이너 → 호스트(DNS 제외)·사설망(10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16) 신규 연결 차단 |
| 접속 차단 | fail2ban 4개 규칙(`sshd`, `rws-ssh`, `rws-ssh-invalid`, `rws-ssh-slow`). **설치 직후 모두 꺼짐** — 게이트웨이·NAT 뒤에서는 학생 전원이 한 IP 로 보이므로 화이트리스트를 먼저 넣고 켭니다 |
| 블랙리스트 | iptables 체인 `RWS-BLOCK` (INPUT·DOCKER-USER 의 22번). DB 가 원본이라 재부팅 후 다시 만들어짐 |

데이터 디렉터리 `/srv/rws-data/app`(DB·로그)은 권한 700 입니다. 위협 모델, 운영자 체크리스트, 알려진 한계는 [security.ko.md](security.ko.md) 에 있습니다.

학생 SSH 실패는 컨테이너 sshd 로그를 수집기가 읽어 `/var/log/rws/ssh-auth.log` 에 한 줄씩 남기고, fail2ban 이 그 파일을 봅니다. Docker DNAT 뒤라 차단은 `DOCKER-USER` 체인에서 합니다.

## 7. 수집·통계

- `collector.py` 가 30초마다 호스트와 컨테이너별 CPU·메모리(cgroup 파일 직접 읽기)·네트워크·홈 사용량·SSH 세션 수를 기록합니다.
- 원본 샘플은 14일, 시간별 롤업은 영구 보관합니다.
- 이벤트(로그인, SSH 접속, 관리자 작업 등)는 `events` 테이블에 남고 CSV·JSON 으로 내보낼 수 있습니다.
- 하루 단위 통계와 비교 분석 화면은 `RWS_TZ` 의 자정을 기준으로 자릅니다.

## 8. 공개 페이지

- `/releases`: 로그인 없이 볼 수 있는 배포 목록. 앱이 지금 응답하는 주소만 보여 주고, 각 사이트의 `<title>` 을 60초 캐시합니다. 좋아요는 브라우저 쿠키당 1회, IP 당 속도 제한.
- `/api/public/qr.svg?u=<주소>`: 이 사이트 자신의 주소만 QR(SVG)로 만들어 줍니다(segno, 오류 정정 M, 결과 캐시). 다른 사이트 주소는 400 으로 거절해 QR 생성기로 악용되지 않게 합니다.
  관리 콘솔(리버스 프록시·인스턴스 배포 탭)과 릴리즈 사이트의 QR 버튼이 같은 전체 화면 뷰어(`static/js/qr.js`)를 씁니다.

## 9. 학생 시작 가이드

학생 포털의 가이드는 이미지의 AI 도구에 따라 바뀌며, 명령어는 계정 정보로 채워져 있습니다.

- **Codex 이미지**: 두 방식 중 선택
  - *터미널에서 바로 쓰기* — SSH 비밀번호로 접속 → `codex login --device-auth` → `codex`. 키 설정이 없어 가장 빠릅니다.
  - *Codex 앱 연결* — 내 PC 에서 SSH 키 생성 → 서버에 공개키 등록 → `~/.ssh/config` 등록 → Codex 앱에서 연결 (Windows / macOS·Linux 별 명령).
  - 로그인 단계 아래 접이식 도움말: ChatGPT 설정 › 보안 맨 아래의 “Codex, Excel, PowerPoint 및 Word의 기기 코드 로그인 활성화” 를 켜야 기기 코드 로그인이 됩니다.
- **기본 이미지**: SSH 접속 → Claude Code 설치(홈에 설치, sudo 불필요) → `claude`.
- 공통: 서버 → GitHub SSH 키 등록 탭(선택).

## 10. 화면 언어 (i18n)

- 한국어 원문이 번역 키입니다. 번역은 `static/i18n/<언어>.json` 한 파일에 모여 있고, 브라우저와 서버가 같은 파일을 씁니다. 번역이 없는 키는 한국어로 나옵니다.
- 언어는 전체 설정 하나입니다 (DB settings `lang`, 처음 값 `RWS_LANG`, 기본 `ko`). 관리 콘솔 › 설정 › 언어 에서 바꾸면 모든 사용자에게 적용되고 학생 AI 환경 설명도 다시 씁니다.
- 브라우저: `static/js/i18n.js` 의 `tx('원문', 인자…)` 가 `{0}` 자리를 채웁니다. 서버가 `<html lang>` 과 `/i18n/<언어>.js`(사전, 파일 변경 시각으로 버전) 를 페이지에 넣습니다. 날짜·숫자는 언어에 맞는 로캘, 시간은 `RWS_TZ` 로 표시합니다.
- 정적 HTML: `{{t:원문}}` 표시를 서버가 렌더링할 때 바꿉니다.
- 서버: `app/i18n.py` 의 `tr()` 가 오류 메시지·초기 설정 점검 등을 번역하고, 모듈 수준 표(KPI·fail2ban 규칙·기본 이미지 이름)는 보낼 때 `tr_tree()` 로 바꿉니다. 학생 AI 환경 설명은 언어별 템플릿(`agentdoc.py`)이 따로 있습니다.
- 관리: `scripts/i18n-check.py` 가 코드에서 키를 모아 빠진 번역·안 쓰는 번역을 보여 줍니다 (`--json` 으로 채울 목록 출력).
- 범위 밖: 컨테이너 안의 로그인 안내(motd)와 이미지 빌드 로그는 한국어 그대로입니다.
