[简体中文](README.md) | **English** | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex is a terminal workspace for Windows, macOS and Linux. Group local shells and SSH sessions by project. Review changes, run a server and watch tests in one window.

[Download](https://opennex.zeadix.com/en/download/) · [Guide](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex with Git and a directory listing on the left, a dev server and tests on the right](assets/readme/en-workspace.webp)

Each workspace keeps its own tabs and split layout. Right-click a tab and choose **Duplicate terminal** to start an independent session with the same shell, working directory and a copy of the recorded command history.

## Open files from directory listings

Run `ls`, `dir` or `Get-ChildItem` in a local terminal. Hold **Ctrl** and hover to see the path. Click to open a file in its default app or a folder in the file manager. On macOS, **⌘** works too.

![Open files from directory listings](assets/readme/en-files.webp)

- **Insert a path.** Drop files or folders into the terminal or pick them from the context menu. Review the absolute paths before pressing Enter.
- **Toggle icons.** Use Quick Settings or Settings → General → Terminal files. Clickable names still work with icons hidden.

## Recall commands with Alt

Tap **Alt** to search history and favorites by command, name or note. Use **↑ ↓** to select and **Enter** to insert. Check the directory, arguments and host before pressing **Enter** again to run.

<img src="assets/readme/en-commands.webp" alt="Recall commands with Alt" width="560">

## Remote access and workspace tools

- **Remote control.** View selected terminals in a phone browser on a trusted LAN. Sessions start read-only. Grant and revoke input access as needed.
- **AI assistant.** Use terminal context to investigate errors and review suggested commands before inserting them.
- **Preferences.** Choose from 9 interface languages, light and dark themes, custom fonts and shortcuts. Click the version number to check for updates.

## Download and install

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
