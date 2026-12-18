# 설치 · 운영 가이드

RWS 를 새 서버에 설치하는 방법입니다. 일은 세 단계로 나뉩니다. English: [install.en.md](install.en.md)

| 단계 | 어디서 | 내용 |
|---|---|---|
| A. 서버 준비 | 서버 터미널 (`scripts/install.sh` 한 번 실행) | 패키지, XFS 데이터 볼륨, Docker 데이터 위치, Python, `.env`, nginx·systemd, 이미지 빌드, 서비스 시작 |
| B. 서버 밖 | DNS·공유기·클라우드 콘솔 | 도메인 연결, HTTPS, 포트 열기·포워딩 |
| C. 나머지 | 브라우저: 관리 콘솔 › **초기 설정** (`/admin/setup`) | 사이트 주소, SSH 호스트, 학생 기본 비밀번호, 사이트 이름·로고, 외부 SSH 포트, 상태 점검과 고치기 버튼 |

**초기 설정** 페이지가 각 항목의 상태를 보여 주고, 서버에서 할 수 있는 일은 버튼으로 처리합니다.
그 밖의 일은 이 문서의 해당 장 번호를 알려 줍니다.

---

## 0. 필요한 것

| 항목 | 최소 | 권장 (학생 19명 기준) |
|---|---|---|
| OS | Ubuntu 22.04 / 24.04, Debian 12 (apt 사용) | Ubuntu 22.04 LTS |
| CPU | 2 vCPU | 4 vCPU 이상 (계정당 1 vCPU 할당, 동시에 다 쓰지는 않음) |
| 메모리 | 4GB | 16GB (계정당 약 768MB, 호스트용 1.5GB 남김) |
| 디스크 | 30GB 여유 | 60GB 이상 (데이터 볼륨 40GB + OS·이미지 원본) |
| 네트워크 | 학생이 접속할 수 있는 주소 (공인 IP 또는 학교·사내망 IP) | 도메인 + HTTPS |
| 권한 | root (sudo) | |

- 아키텍처는 amd64 기준으로 만들어져 있습니다. arm64 서버도 동작하지만 워크스페이스 이미지를 그 서버에서 빌드해야 합니다.
- 메모리는 `(호스트 RAM − 1.5GB) ÷ 계정 수` 로 계정당 기본값이 정해집니다. 계정 수는 `.env` 의 `RWS_USER_COUNT` 입니다.

### 메모리 한도와 순간 허용량
- 계정의 메모리 한도는 컨테이너가 쓸 수 있는 RAM 상한(`memory.max`)입니다. 넘으면 바로 죽지 않고, 그 컨테이너의 메모리가 디스크 스왑으로 밀려나며 느려집니다.
- 스왑은 계정마다 **순간 허용량**(기본 512MB, `memory.swap.max`)까지 쓸 수 있고, 그것까지 다 차면 그때 강제 종료됩니다. 768MB 계정이면 RAM 768MB + 스왑 512MB 입니다.
- `memory.high`(소프트 한도)는 쓰지 않습니다. 스왑이 다 찬 상태에서 high 를 넘으면 커널이 프로세스를 계속 멈춰 세워, 종료되지도 않고 굳어 버리기 때문입니다.
- 순간 허용량은 관리 콘솔 › 설정 › 호스트 메모리에서 바꾸며, 저장하면 모든 인스턴스에 바로 적용됩니다. 0이면 한도에서 바로 종료됩니다(예전 동작).
- 호스트에 스왑이 없으면 순간 허용량은 효과가 없고 한도에서 바로 종료됩니다. `install.sh` 가 스왑 파일을 만들어 둡니다.
- 클라우드·가상화 VM 에서 `free -m` 의 total 이 할당받은 메모리보다 작으면 하이퍼바이저의 메모리 벌룬일 수 있습니다. 콘솔 › 설정 › 호스트 메모리에 실제 용량을 넣거나, 호스트에서 벌룬을 끄세요.

---

## 1. 서버 준비

```bash
sudo apt-get update && sudo apt-get install -y git
git clone <이 저장소 주소> ~/rws && cd ~/rws
sudo scripts/install.sh --domain lab.example.com          # 먼저 --dry-run 으로 확인해도 됩니다
```

`install.sh` 가 하는 일 (여러 번 실행해도 됩니다. 이미 된 단계는 건너뜁니다):

1. **패키지**: `docker.io nginx python3-venv xfsprogs curl` (Docker 공식 저장소의 `docker-ce` 가 이미 있으면 그대로 씀)
2. **데이터 볼륨**: `/var/lib/rws-xfs.img`(기본 40GB, `--data-size`)을 XFS 로 만들어 `/srv/rws-data` 에 `prjquota` 로 마운트하고 `/etc/fstab` 에 등록 → [2장](#2-데이터-볼륨-xfs)
3. **Docker 데이터 위치**를 `/srv/rws-data/docker` 로 옮김 (`/etc/docker/daemon.json`) → [3장](#3-docker-데이터-위치)
4. **스왑 파일** `/swap.rws` (기본 2GB, `.env` 의 `RWS_SWAP_MB`, 0이면 건너뜀)을 만들고 `/etc/fstab` 에 등록, `vm.swappiness=10`. 이미 스왑이 있으면 그대로 둡니다 → 아래 ‘메모리 한도와 순간 허용량’
5. **Python 가상환경** `.venv` + `requirements.txt`
6. **`.env`**: 없으면 `.env.example` 을 복사해 도메인과 무작위 학생 기본 비밀번호를 채움
7. **nginx 사이트 + systemd 유닛** 설치 (`scripts/render-deploy.sh --install`). 기본 nginx 사이트(`sites-enabled/default`)는 포트 80 을 두고 겹쳐서 비활성화합니다
8. **워크스페이스 이미지** `rws-workspace:basic`, `rws-workspace:codex` 빌드 (10분 정도, `--skip-images` 로 미루고 콘솔에서 빌드 가능)
9. **서비스 시작** `rws`, `rws-codex-update.timer` 를 켜고 응답을 확인한 뒤 **관리자 초기 비밀번호**를 출력

끝나면 `http://<서버 주소>/admin/setup` 으로 접속해 `admin` / 출력된 비밀번호로 로그인합니다. 첫 로그인 때 관리자 비밀번호를 바꿉니다.

> 관리자 비밀번호를 잃어버렸으면: `sudo grep "initial password" /srv/rws-data/app/rws.log`.
> 이미 바꾼 뒤라면 DB 를 고쳐야 합니다 ([8장](#8-문제-해결)).

### 수동으로 설치할 때
`install.sh` 를 쓰지 않으면 2~3장의 볼륨·Docker 설정을 직접 한 뒤 아래를 실행합니다.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env && chmod 600 .env && vi .env
sudo scripts/render-deploy.sh --install
cd workspace && sudo docker build --target basic -t rws-workspace:basic . && sudo docker build --target codex -t rws-workspace:codex . && cd ..
sudo systemctl enable --now rws rws-codex-update.timer
```

---

## 2. 데이터 볼륨 (XFS)

학생 홈 디렉터리 용량 제한(계정별 1.5GB 등)은 **XFS 프로젝트 쿼터**로 걸고, 컨테이너 시스템 영역 한도(`storage_opt size`)는 **XFS 위의 overlay2 + pquota** 에서만 동작합니다.
그래서 DB, 학생 홈, Docker 데이터가 모두 `prjquota` 로 마운트된 XFS 에 있어야 합니다.

`install.sh` 는 루프 이미지 파일을 씁니다. 이미 빈 디스크(예: 클라우드 추가 볼륨 `/dev/vdb`)가 있으면 그쪽이 더 빠릅니다.

```bash
sudo mkfs.xfs /dev/vdb                       # 디스크의 내용이 모두 지워집니다
sudo mkdir -p /srv/rws-data
echo '/dev/vdb /srv/rws-data xfs prjquota,nofail 0 0' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount /srv/rws-data
findmnt /srv/rws-data                        # OPTIONS 에 prjquota 가 보여야 함
```

- 위치를 바꾸려면 `.env` 의 `RWS_DATA_MOUNT` 를 바꾸고 3장의 `data-root` 도 그 아래로 맞춥니다.
- 크기 늘리기 (루프 이미지): 서비스와 Docker 를 멈춘 뒤 `sudo truncate -s +20G /var/lib/rws-xfs.img && sudo losetup -c $(losetup -j /var/lib/rws-xfs.img | cut -d: -f1) && sudo xfs_growfs /srv/rws-data`.
- **루트 파일시스템이 이미 XFS** 이고 `prjquota` 로 마운트되어 있다면 별도 볼륨 없이 써도 됩니다 (커널 부팅 옵션 `rootflags=prjquota` 필요).

## 3. Docker 데이터 위치

`/etc/docker/daemon.json`:

```json
{"data-root": "/srv/rws-data/docker", "storage-driver": "overlay2", "mtu": 1400,
 "log-driver": "json-file", "log-opts": {"max-size": "10m", "max-file": "3"}}
```

`sudo systemctl restart docker` 후 `docker info | grep -E 'Root Dir|Storage Driver'` 로 확인합니다.

- 기존 Docker 데이터는 옮겨지지 않습니다. 같은 서버에 다른 컨테이너가 있었다면 먼저 `rsync -aHAX /var/lib/docker/ /srv/rws-data/docker/` 로 옮기세요.
- `mtu`: 서버 네트워크 MTU 보다 작아야 합니다. 클라우드(MTU 1450 등)에서 학생 컨테이너의 인터넷 연결이 멈추면 이 값 때문입니다. 학생 네트워크 MTU 는 `.env` 의 `RWS_NETWORK_MTU` (기본 1400) 입니다.

---

## 4. 도메인과 HTTPS

### 도메인
DNS 에 `A` 레코드로 서버 공인 IP 를 연결합니다 (예: `lab.example.com → 203.0.113.10`).
도메인이 없으면 IP 주소로도 동작합니다. 그때는 초기 설정에서 사이트 주소를 `http://203.0.113.10` 으로, SSH 호스트를 IP 로 입력합니다.

### HTTPS: 셋 중 하나
포털은 로그인 비밀번호를 주고받으므로, 학교·사내망 밖에 공개한다면 HTTPS 가 필요합니다.

**(1) 서버 nginx 에 직접 인증서 — certbot (가장 흔함)**
```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d lab.example.com      # 80 포트가 인터넷에서 열려 있어야 함
```
certbot 은 `/etc/nginx/sites-available/rws` 에 443 설정을 추가합니다.
`render-deploy.sh --install`(초기 설정의 ‘설정 적용’ 버튼)을 다시 실행하면 이 파일을 덮어쓰니, 그 뒤에는 `sudo certbot --nginx -d lab.example.com --reinstall` 로 다시 붙이세요.

**(2) 앞단 TLS 게이트웨이 / 리버스 프록시** (학교 게이트웨이, Cloudflare, 클라우드 로드밸런서)
- 게이트웨이가 HTTPS 를 끝내고 이 서버의 **80 포트**로 넘기는 구성입니다.
- 게이트웨이가 `X-Forwarded-Proto: https` 헤더를 보내야 합니다. 안 보내는 게이트웨이라면 `.env` 에 `RWS_FORWARDED_PROTO=https` 를 넣고 ‘설정 적용’.
- **업로드 크기 제한**: 관리 콘솔의 이미지 파일 업로드(최대 8GB)가 게이트웨이 한도에 걸릴 수 있습니다 (Cloudflare 무료 100MB 등). 큰 이미지는 레지스트리 방식으로 받으세요.
- **WebSocket** 을 허용해야 학생 앱의 실시간 기능(HMR, 소켓)이 동작합니다.

**(3) HTTPS 없이** (교실 내부망 전용)
기본값 `RWS_COOKIE_SECURE=auto` 면 http 접속에서도 로그인됩니다. 초기 설정이 ‘HTTPS 확인 필요’로 표시하는 것은 정상입니다.

| `.env` | 의미 |
|---|---|
| `RWS_COOKIE_SECURE=auto` (기본) | 접속이 https 면 Secure 쿠키, http 면 일반 쿠키 |
| `RWS_COOKIE_SECURE=1` | 항상 Secure (https 전용 운영, 권장) |
| `RWS_FORWARDED_PROTO=auto` (기본) | 게이트웨이의 `X-Forwarded-Proto` 를 따르고, 없으면 실제 접속 방식 |

---

## 5. 포트포워딩과 방화벽

### 열어야 하는 포트
| 포트 | 용도 | 어디서 |
|---|---|---|
| 80 | 포털 + 학생 배포 사이트 (http, certbot 인증) | 인터넷 → 서버 |
| 443 | HTTPS (4장의 (1) 방식일 때) | 인터넷 → 서버 |
| 50000 ~ 50000+계정 수−1 | 학생 SSH (기본 50000~50018, user00=50000) | 학생 → 서버 (또는 게이트웨이 → 서버) |
| 22 | 서버 관리용 SSH | 관리자만 |

시작 포트는 SSH 포트 메뉴의 ‘내부 포트 일괄 지정’으로, 새 계정 기본값은 `.env` 의 `RWS_SSH_PORT_START` 로 바꿉니다.

**서버 방화벽 (ufw 를 쓸 때)**
```bash
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 50000:50018/tcp && sudo ufw allow OpenSSH
```
> Docker 가 게시한 포트(학생 SSH)는 ufw 규칙보다 먼저 처리되어 ufw 를 켜 두어도 열립니다. 막으려면 클라우드 보안 그룹이나 공유기에서 막으세요.

**클라우드 보안 그룹** (AWS, GCP, 오라클, NCP 등): 위 표의 포트를 인바운드로 허용합니다.

### 공유기·게이트웨이 뒤에 있을 때 (외부 포트 ≠ 내부 포트)
학생이 접속하는 **외부 포트**를 게이트웨이에서 서버의 **내부 포트**로 포워딩합니다.

```
학생 → 게이트웨이:38821  →  서버:50001 (user01 컨테이너)
```

1. 게이트웨이(공유기) 관리 화면에서 외부 포트 → `서버IP:5000N` 포워딩 규칙을 계정 수만큼 만듭니다. 외부 포트는 아무 번호나 됩니다.
2. 관리 콘솔 › **SSH 포트** › ‘붙여넣기로 입력’에 `user01 38821` 형식으로 한 줄씩 붙여 넣습니다. 학생 포털에는 이 외부 포트가 안내됩니다.
3. ‘전체 점검’ 버튼: 서버가 외부 주소로 직접 접속해 보고 계정마다 정상 / 응답 없음 / 다른 계정으로 연결됨을 알려 줍니다.

### 게이트웨이 없이 서버에 직접 접속할 때
외부 포트 = 내부 포트입니다. 초기 설정의 **‘내부 포트와 같게 지정’** 버튼을 한 번 누르면 됩니다.

---

## 6. 브라우저에서 마무리: 관리 콘솔 › 초기 설정

| 항목 | 할 일 |
|---|---|
| 사이트 주소 | `https://lab.example.com`. ‘이 주소 쓰기’로 지금 접속한 주소를 채울 수 있음. 학생 배포 URL 의 기준 |
| SSH 접속 호스트 | 보통 도메인과 같음. 게이트웨이를 쓰면 게이트웨이 주소 |
| 학생 기본 비밀번호 | 첫 로그인·초기화에 쓰는 값. 바꾸면 아직 기본값인 계정도 함께 바뀜 |
| 사이트 이름 · 로고 | 기본 RWS. 로고는 설정 메뉴에서 업로드 |
| 기본 워크스페이스 이미지 | 없으면 ‘이미지 빌드’ |
| nginx · systemd 설정 | 템플릿과 다르면 ‘설정 적용’ (`nginx -t` 실패 시 자동 복구) |
| Codex 자동 업데이트 | ‘켜기’ |
| 학생 컨테이너 격리 | 규칙이 없으면 ‘지금 적용’ |
| 외부 SSH 포트 / 포워딩 점검 | 5장 |

그다음 할 일:
- 설정 › 기본 리소스(메모리·CPU·디스크), 공지
- 워크스페이스 이미지 › 추가 이미지 (`docs/workspace-image.ko.md`)
- 학생이 포털에 로그인하면 ‘승인 요청’이 생깁니다 → 인스턴스에서 승인하면 컨테이너가 만들어집니다
- [security.ko.md](security.ko.md) 의 운영자 체크리스트 확인 (관리자·기본 비밀번호, fail2ban 화이트리스트, HTTPS)

---

## 7. `.env` 에서만 바꿀 수 있는 값

바꾼 뒤 `sudo scripts/render-deploy.sh --install && sudo systemctl restart rws` (전체 목록과 설명은 `.env.example`).

| 변수 | 기본 | 비고 |
|---|---|---|
| `RWS_USER_COUNT` | 19 | 계정 user00~user{N−1}. **늘리기만** 하세요. 줄이면 남는 계정의 컨테이너를 먼저 정리해야 합니다 |
| `RWS_PORT` | 8100 | 제어 서버 내부 포트 (127.0.0.1) |
| `RWS_DATA_MOUNT` | /srv/rws-data | 2·3장과 함께 바꿈 |
| `RWS_SUBNET` | 172.30.0.0/24 | 서버의 다른 네트워크와 겹치면 변경. 이미 만든 컨테이너는 ‘초기화’ 필요 |
| `RWS_NETWORK_MTU` | 1400 | 3장 |
| `RWS_LANG` | ko | 처음 화면 언어 (`ko`/`en`). 콘솔 설정 › 언어 에서 바꿀 수 있음 |
| `RWS_TZ` | Asia/Seoul | 시간대: 학생 컨테이너(이미지 다시 빌드), 통계의 하루 경계, Codex 자동 업데이트 시각(`render-deploy.sh --install` 다시 실행) |
| `RWS_APT_MIRROR` | (공식) | 이미지 빌드용 apt 미러. 한국이면 `http://mirror.kakao.com` |
| `RWS_IMAGE_UPLOAD_MAX_MB` | 8192 | 콘솔 이미지 업로드 한도 |
| `RWS_ADMIN_PASSWORD` | (무작위) | 처음 DB 를 만들 때만 사용 |

`RWS_DOMAIN`, `RWS_SITE_URL`, `RWS_SSH_HOST`, `RWS_DEFAULT_PASSWORD`, `RWS_BRAND`, `RWS_LANG` 은 **처음 값**일 뿐이고, 콘솔에서 저장하면 콘솔 값이 우선합니다.

---

## 8. 문제 해결

| 증상 | 확인 |
|---|---|
| 포털이 안 열림 (502/연결 거부) | `sudo systemctl status rws`, `sudo tail -50 /srv/rws-data/app/rws.log`, `sudo nginx -t` |
| 로그인해도 다시 로그인 화면 | http 로 접속하는데 `RWS_COOKIE_SECURE=1` 인 경우 → `auto` 로 |
| 학생 사이트가 502 | 학생 앱이 꺼져 있거나 `0.0.0.0` 이 아닌 주소로 열림. 포털의 배포 탭에서 포트 확인 |
| 컨테이너 생성 실패 `storage-opt is supported only for overlay over xfs with 'pquota'` | 2·3장: Docker 데이터가 prjquota XFS 위에 있어야 함 |
| 학생 컨테이너에서 인터넷이 느리거나 멈춤 | 3장의 MTU |
| SSH 포워딩 점검 ‘응답 없음’ | 5장: 방화벽·보안 그룹·게이트웨이 포워딩 |
| 관리자 비밀번호 분실 | `cd ~/rws && sudo .venv/bin/python -c "from app import db, auth; db.init(); db.ex(\"UPDATE users SET password_hash=?, must_change=1 WHERE username='admin'\", (auth.hash_password('임시비밀번호'),))"` 후 `임시비밀번호` 로 로그인 |
| 이미지 빌드 실패 | `/srv/rws-data/app/image-build.log`. apt 미러 문제면 `RWS_APT_MIRROR` 를 비우거나 변경 |

## 9. 백업 · 업데이트 · 제거

**백업**: `/srv/rws-data/app/rws.db`(계정·설정·기록)와 `/srv/rws-data/homes/`(학생 파일). 관리 콘솔 › 활동 분석의 JSON 내보내기로 기록을 받을 수 있습니다.
```bash
sudo sqlite3 /srv/rws-data/app/rws.db ".backup /root/rws-$(date +%F).db"
sudo tar czf /root/rws-homes-$(date +%F).tgz -C /srv/rws-data homes
```

**업데이트**
```bash
cd ~/rws && git pull && .venv/bin/pip install -r requirements.txt
sudo scripts/render-deploy.sh --install && sudo systemctl restart rws
```
학생 컨테이너는 재시작되지 않습니다. 새 이미지와 컨테이너 보안 설정(권한 제한 등)은 계정별 ‘초기화’, ‘이미지 변경’, 리소스 설정 저장으로 컨테이너를 다시 만들 때 적용됩니다.

**제거**
```bash
sudo systemctl disable --now rws rws-codex-update.timer
sudo docker rm -f $(sudo docker ps -aq --filter label=rws=1)
sudo rm /etc/nginx/sites-enabled/rws /etc/systemd/system/rws*.service /etc/systemd/system/rws-codex-update.timer
sudo systemctl daemon-reload && sudo systemctl reload nginx
# 데이터까지 지우려면: /etc/fstab 의 /srv/rws-data 줄 삭제 → sudo umount /srv/rws-data → 이미지 파일 삭제
```

## 10. GWS에서 RWS로 이전

v1.1 부터 내부 이름이 `gws` 에서 `rws` 로 바뀌었습니다 (서비스 `rws.service`, 데이터 `/srv/rws-data`, 이미지 `rws-workspace:*`, 네트워크 `rws-net`, 환경변수 `RWS_*`, 프로젝트 폴더 `~/rws`). 화면에 보이는 사이트 이름은 `RWS_BRAND` 나 콘솔 설정 값이라 그대로입니다.

v1.0 (`gws` 이름)으로 설치한 서버는 코드를 받은 뒤 이전 스크립트를 한 번 실행합니다.
```bash
cd ~/gws && git pull
sudo scripts/migrate-gws-to-rws.sh --dry-run   # 할 일 미리 보기
sudo scripts/migrate-gws-to-rws.sh             # 포털과 학생 서버가 몇 분 멈춤
cd ~/rws
```
- 하는 일: 서비스 중지 → 학생 컨테이너 삭제(홈 파일은 유지) → 이미지 이름 변경 → 데이터 볼륨 `/var/lib/gws-xfs.img`·`/srv/gws-data` 를 `rws` 이름으로 옮기고 `/etc/fstab`·Docker `data-root` 수정 → `gws.db`·`gws.log` 이름 변경 → 폴더 `~/gws` → `~/rws`, `.env` 의 `GWS_` → `RWS_` → nginx·systemd 를 새 이름으로 설치하고 시작.
- 모든 웹 세션이 로그아웃됩니다 (쿠키 이름 변경). 승인된 계정의 컨테이너는 다음 ‘시작’ 때 홈 디렉터리에서 다시 만들어지므로, 홈 밖에 apt 로 설치한 패키지는 다시 설치해야 합니다.
- 옛 이름도 계속 인식합니다: `.env` 의 `GWS_*`, 직접 만든 이미지의 `GWS_USER`·`GWS_UID`·`/etc/ssh/gws_keys`, 학생 홈의 `~/.gws/autostart`·`~/.config/gws/no-agent-sync`, 파일 안의 `GWS:BEGIN` 구역.
