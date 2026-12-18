# 워크스페이스 이미지 만들기

관리 콘솔 › **워크스페이스 이미지**에서 추가하는 이미지가 지켜야 할 조건입니다. English: [workspace-image.en.md](workspace-image.en.md)
포털은 학생 컨테이너를 **밖에서 조작**합니다. 계정을 만들고, 비밀번호를 넣고, SSH 설정을 고치고, 앱을 자동 실행합니다.
그래서 아래 조건을 지키지 않은 이미지로 컨테이너를 만들면 SSH 접속, 비밀번호, 자동 실행, 접속 기록이 동작하지 않습니다.

> **가장 쉬운 방법: 기본 이미지를 바탕으로 만드세요.** `FROM rws-workspace:basic` 으로 시작하면 아래 조건이 모두 이미 갖춰져 있습니다.
> 필요한 프로그램만 더 설치하면 됩니다.

```dockerfile
FROM rws-workspace:basic
# 예: Java 실습용
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk maven \
 && apt-get clean && rm -rf /var/lib/apt/lists/*
# ENTRYPOINT 는 바꾸지 않습니다 (기본 이미지의 /usr/local/bin/entrypoint.sh 를 그대로 씀)
```

```bash
sudo docker build -t my-java-ws:1 .
# 콘솔 › 워크스페이스 이미지 › 이미지 추가 › 서버 이미지 › my-java-ws:1
```

---

## 필수 조건

### 1. 플랫폼
- **linux/amd64** 등 서버와 같은 아키텍처여야 합니다. 맥(Apple Silicon)에서 빌드했다면 `docker build --platform linux/amd64` 를 쓰세요.
- Debian/Ubuntu 계열을 권장합니다. 아래 명령(`useradd`, `chpasswd`, `sudo` 그룹)이 그대로 동작해야 합니다.

### 2. 엔트리포인트가 하는 일 (컨테이너가 시작될 때마다 실행)
포털은 컨테이너를 만들 때 환경변수를 넘깁니다.

| 환경변수 | 예 | 뜻 |
|---|---|---|
| `RWS_USER` | `user01` | 학생 계정 이름 |
| `RWS_UID` | `2001` | 계정 UID·GID. 홈 디렉터리 파일 소유자가 이 번호라 반드시 맞춰야 함 |
| `TZ` | `Asia/Seoul` | 시간대 |

엔트리포인트는 순서대로 다음을 해야 합니다 (참고: `workspace/entrypoint.sh`).

1. `/etc/ssh/rws_keys/` 에 호스트 키가 없으면 만든다 (`ssh_host_ed25519_key`, `ssh_host_rsa_key`). 이 폴더는 포털이 바인드 마운트하므로 초기화해도 키가 유지됩니다.
2. 계정이 없으면 만든다: 그룹·사용자 UID/GID = `RWS_UID`, 홈 `/home/$RWS_USER`, 셸 `/bin/bash`, **`sudo` 그룹**.
3. 홈에 `.bashrc` 가 없으면 `/etc/skel` 을 복사하고, 홈 소유자를 `RWS_UID` 로 맞춘다. 홈은 포털이 마운트하는 학생 디스크입니다(용량 제한 있음).
4. **마지막에 `exec /usr/sbin/sshd -D -e`** 로 sshd 를 포그라운드에서 실행한다.
   - `-e`: 로그를 표준 에러로 보냄 → 포털이 `docker logs` 에서 `Accepted ... for user01` 을 읽어 SSH 접속 기록을 남깁니다.
   - 엔트리포인트가 끝나 버리거나 sshd 를 백그라운드로 띄우면 컨테이너가 바로 종료됩니다.

### 3. SSH 설정 (`/etc/ssh/sshd_config`)
- `Port 22`
- `HostKey /etc/ssh/rws_keys/ssh_host_ed25519_key`, `HostKey /etc/ssh/rws_keys/ssh_host_rsa_key`
- `PasswordAuthentication yes`: 학생은 포털에 표시되는 SSH 비밀번호로 접속합니다. `PubkeyAuthentication yes` 도 켜 두세요.
- `UsePAM yes`, `PermitRootLogin no`
- PID 파일이 기본 위치(`/run/sshd.pid`)에 있어야 하고 `/run/sshd` 폴더가 있어야 합니다.
- 포털이 시작할 때마다 이 파일 **맨 앞**에 `AllowUsers <계정>` 등 보안 설정을 끼워 넣고 `sshd -t` 로 검사한 뒤 `kill -HUP` 으로 다시 읽게 합니다. 파일이 쓰기 가능해야 하고, `sshd -t` 가 통과해야 합니다.

### 4. 꼭 있어야 하는 프로그램
| 프로그램 | 쓰는 곳 |
|---|---|
| `bash` | 계정 셸, 앱 자동 실행 |
| `sudo` | 학생이 패키지 설치 (`sudo` 그룹) |
| `chpasswd` (passwd 패키지) | SSH 비밀번호 설정·재발급 |
| `tmux` | `~/.rws/autostart` 앱 자동 실행 (세션 `autostart`) |
| `python3` | 학생 AI 환경 설명(`AGENTS.md`, `CLAUDE.md`) 자동 갱신 |
| `sed`, `mktemp`, `cmp`(diffutils), `pgrep`(procps) | SSH 보안 설정 적용, 상태 확인 |
| `openssh-server` (`/usr/sbin/sshd`) | SSH 접속 |

### 5. 하면 안 되는 것
- `USER` 를 root 가 아닌 사용자로 바꾸기: 엔트리포인트는 root 로 실행돼야 계정을 만들 수 있습니다.
- `EXPOSE`/포트를 22 말고 다른 곳에서 SSH 로 쓰기
- `/home` 아래에 미리 파일을 넣어 두기: 학생 홈 디스크가 그 위에 마운트되어 보이지 않습니다. 기본 파일은 `/etc/skel` 에 넣으세요.
- 이미지 크기를 지나치게 키우기: 계정마다 시스템 영역(기본 512MB) 한도가 있고, 설치한 만큼 서버 디스크를 씁니다.

### 6. 권한 제한
학생 컨테이너는 Docker 기본 권한에서 **`NET_RAW` 를 뺀 상태**로 실행됩니다(같은 브리지에서 패킷 위조를 막기 위해). raw 소켓이 필요한 프로그램(`tcpdump`, `nmap -sS` 등)은 동작하지 않습니다.
파일 권한(`setcap`)으로 `cap_net_raw` 를 요구하는 실행 파일은 아예 실행되지 않으므로, 이미지에서 `setcap -r <파일>` 로 빼 주세요. `ping` 은 기본 이미지에서 이미 빼 두어 일반 ICMP 소켓으로 동작합니다. 등록 검사도 같은 권한으로 실행됩니다.

---

## 권장 사항
- **AI 도구 선택**: 이미지를 추가할 때 고르는 AI 도구(Codex / Claude Code)에 따라 학생 포털의 시작 가이드와 `AGENTS.md` 안내가 달라집니다. Codex CLI 를 넣은 이미지는 기본 Codex 이미지(`rws-workspace:codex`)를 바탕으로 만들고 Codex 를 고르세요.
- **학생 안내 문구**: 학생 AI 환경 설명은 서버를 "Ubuntu 22.04 · Node.js 22 · Python 3.10" 으로 소개합니다. 기본 이미지를 바탕으로 만들면 이 내용이 맞습니다.
- **로그인 배너**: `/etc/motd` 에 이미지에 들어 있는 도구 안내를 한 줄 추가하면 학생이 SSH 로 들어왔을 때 보입니다.
- **태그 관리**: 서버 이미지 방식으로 등록한 뒤 같은 태그로 다시 빌드하면, 이후 다시 만들어지는 컨테이너(이미지 변경·초기화·리소스 재설정)부터 새 이미지가 쓰입니다. 바뀐 내용을 구분하려면 `:1`, `:2` 처럼 새 태그로 등록하는 편이 안전합니다.

## 등록할 때 자동 검사하는 항목
콘솔이 네트워크 없는 테스트 컨테이너를 띄워 다음을 확인하고, 하나라도 실패하면 등록하지 않습니다 (목록의 ‘검사’ 버튼으로 다시 실행 가능).

1. 서버와 아키텍처가 같은지
2. 40초 안에 sshd 가 실행되는지 (컨테이너가 종료되면 마지막 로그를 보여 줌)
3. `RWS_USER`/`RWS_UID` 로 계정이 만들어졌는지
4. `/etc/ssh/rws_keys` 에 호스트 키가 생겼는지, `/etc/ssh/sshd_config` 가 있는지
5. bash, sudo, chpasswd, tmux, python3, sed·mktemp·cmp 가 있는지
6. 포털이 쓰는 방식 그대로 SSH 보안 설정을 적용할 수 있는지 (`sshd -t` 통과, `/run/sshd.pid` 로 다시 읽기)

## 파일로 올릴 때
```bash
docker save my-java-ws:1 | gzip > my-java-ws.tar.gz   # 이미지 1개만
```
콘솔 › 이미지 추가 › 파일 업로드. 최대 크기는 `RWS_IMAGE_UPLOAD_MAX_MB`(기본 8GB)입니다.
큰 이미지는 레지스트리(`ghcr.io` 등)에 올린 뒤 ‘레지스트리’ 방식으로 받는 편이 빠르고 안정적입니다.
