[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | **한국어** | [हिन्दी](README.hi.md)

# OpenNex

프로젝트별로 분할 창, 탭, SSH 세션을 관리하는 터미널입니다. 9개 언어를 지원합니다.

[다운로드](https://opennex.zeadix.com/en/download/) · [사용 가이드](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex](https://opennex.zeadix.com/ss/en-workspace.webp)

- 기록과 즐겨찾기에서 명령을 검색하고 인수를 확인한 뒤 실행할 수 있습니다.
- 선택한 터미널을 휴대폰에서 읽기 전용으로 보고 필요할 때 입력을 허용할 수 있습니다.

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## 개발 및 테스트

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

데스크톱 저장소 루트에서 실행합니다. 처음 실행할 때 누락된 의존성을 자동 설치합니다. 잠금 파일 변경 후 `python3 run.py setup` (Windows · `py -3 run.py setup`)을 실행하세요.

### 모든 플랫폼에서 실행

Vite와 앱을 함께 시작하고 종료 시 서버를 닫습니다. 개발 시 5183 포트가 사용 중이면 다음 빈 포트를 선택합니다. 브라우저 테스트는 5185 포트를 사용합니다.

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### 검사 및 테스트

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## 로컬 빌드

프런트엔드를 빌드하고 운영체제와 아키텍처에 맞는 형식을 선택합니다. 개별 형식도 지정할 수 있습니다. 로컬 빌드에는 서명된 업데이트가 포함되지 않습니다.

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | 실행 파일만 생성 |
| `python3 run.py package` | `py -3 run.py package` | 설치 패키지 |

Linux에서 librsvg 개발 패키지가 없으면 deb만 생성합니다. AppImage를 만들려면 의존성을 설치하세요.

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | 설치 패키지 | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

출력 폴더

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

서명된 정식 릴리스는 CI에서 처리합니다. [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
