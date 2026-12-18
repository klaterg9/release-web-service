# RWS — Release Web Service

**한국어** · 바이브 코딩 실습 서버 배포 시스템. 학생 계정마다 Docker 컨테이너 기반 개인 리눅스 서버를 할당하고, 웹 포털에서 승인·관리·모니터링합니다. 학생은 AI 코딩 도구(Codex CLI, Claude Code)로 만든 앱을 같은 사이트의 경로로 공개합니다.

**English** · A practice-server platform for "vibe coding" classes. Every student account gets its own Linux server as a Docker container, managed from a web portal (approval, resources, monitoring). Students build apps with AI coding tools (Codex CLI, Claude Code) and publish them under a path on the same site.

| 문서 | 한국어 | English |
|---|---|---|
| 개요 · Overview | [README.ko.md](README.ko.md) | [README.en.md](README.en.md) |
| 설치 · 운영 / Installation | [docs/install.ko.md](docs/install.ko.md) | [docs/install.en.md](docs/install.en.md) |
| 아키텍처 / Architecture | [docs/architecture.ko.md](docs/architecture.ko.md) | [docs/architecture.en.md](docs/architecture.en.md) |
| 보안 / Security | [docs/security.ko.md](docs/security.ko.md) | [docs/security.en.md](docs/security.en.md) |
| 워크스페이스 이미지 / Workspace images | [docs/workspace-image.ko.md](docs/workspace-image.ko.md) | [docs/workspace-image.en.md](docs/workspace-image.en.md) |

화면 언어는 관리 콘솔 › 설정 › 언어에서 바꿉니다 (기본 한국어, `.env` 의 `RWS_LANG`).
The UI language is set in Admin console › Settings › Language (default Korean; `RWS_LANG=en` in `.env` for English from the start).

```bash
git clone <this repo> ~/rws && cd ~/rws
sudo scripts/install.sh --domain lab.example.com
```

License: MIT — [LICENSE](LICENSE)
