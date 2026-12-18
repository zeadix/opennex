[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | **한국어** | [हिन्दी](README.hi.md)

# OpenNex

OpenNex는 Windows, macOS, Linux에서 로컬 터미널과 SSH 세션을 프로젝트별로 관리합니다. 한 창에서 코드 변경 사항, 개발 서버, 테스트 결과를 함께 확인하세요.

[다운로드](https://opennex.zeadix.com/en/download/) · [사용 가이드](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![Git과 파일 목록, 개발 서버, 테스트가 표시된 분할 화면](assets/readme/en-workspace.webp)

작업 공간별로 탭과 분할 레이아웃을 저장합니다. 탭을 마우스 오른쪽 버튼으로 클릭해 복제하면 같은 셸과 작업 폴더에서 기록된 명령 내역을 복사한 독립 세션이 열립니다.

## 목록에서 파일 열기

로컬에서 `ls`, `dir` 또는 `Get-ChildItem`을 실행하세요. **Ctrl** 키를 누른 채 이름에 마우스를 올리면 경로가 표시됩니다. 클릭하면 파일은 기본 앱으로, 폴더는 파일 관리자로 열립니다. macOS에서는 **⌘** 키도 사용할 수 있습니다.

![목록에서 파일 열기](assets/readme/en-files.webp)

- **경로 삽입**　파일이나 폴더를 끌어 놓거나 우클릭 메뉴에서 선택하세요. 절대 경로를 확인하고 Enter를 누르세요.
- **아이콘 표시**　빠른 설정 또는 일반 설정에서 아이콘을 숨겨도 이름을 클릭할 수 있습니다.

## Alt로 명령 찾기

**Alt** 키를 짧게 눌러 기록과 즐겨찾기에서 명령, 이름, 메모를 검색하세요. **↑ ↓** 로 선택하고 **Enter** 로 삽입하세요. 폴더, 인수, 호스트를 확인한 뒤 **Enter** 를 한 번 더 누르면 실행됩니다.

<img src="assets/readme/en-commands.webp" alt="Alt로 명령 찾기" width="560">

## 원격 제어와 도구

- **원격 제어**　신뢰할 수 있는 로컬 네트워크에서 휴대폰 브라우저로 선택한 터미널을 확인하세요. 기본값은 읽기 전용이며 입력 권한은 언제든 부여하거나 취소할 수 있습니다.
- **AI 도우미**　터미널 출력을 바탕으로 오류를 분석하고 제안된 명령을 삽입하기 전에 검토하세요.
- **개인 설정**　9개 언어와 밝은 테마, 어두운 테마, 사용자 지정 글꼴과 단축키를 지원합니다. 버전 번호를 클릭하면 업데이트를 확인할 수 있습니다.

## 다운로드 및 설치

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
