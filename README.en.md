[简体中文](README.md) | **English** | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

A cross-platform terminal workspace with split panes, tabs and SSH sessions grouped by project. Available in 9 languages.

[Download](https://opennex.zeadix.com/en/download/) · [Guide](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex](https://opennex.zeadix.com/ss/en-workspace.webp)

- Search command history and favorites, then review arguments before running a command.
- Share selected terminals with your phone in read-only mode and grant input access when needed.

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## Development and testing

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

Run from the desktop repository root. Missing frontend dependencies install automatically on first use. Run `python3 run.py setup` (Windows · `py -3 run.py setup`) after lockfile changes.

### Cross-platform launch

The launcher starts Vite and the app together and stops its server on exit. Development starts at port 5183 and picks the next available port if busy. The browser tests use 5185.

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### Checks and tests

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## Local builds

Packaging rebuilds the frontend and selects formats for the host OS and architecture. You can also request a single format. Local builds omit signed updater packages.

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | Executable only |
| `python3 run.py package` | `py -3 run.py package` | Installers |

Without the librsvg development package, the default Linux build produces only a deb. Install the dependency for AppImage.

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | Installers | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

Output directory

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

CI handles signed releases. [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
